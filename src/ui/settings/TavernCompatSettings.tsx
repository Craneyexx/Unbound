import { useEffect, useState } from 'react';
import {
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
  resolveGlobalPresetId,
  type TavernCompatPreferences,
} from '@core/theater/appPreferences.js';
import { FolioSwitch } from '@ui/components/primitives/index.js';
import { Ink } from './SettingsTools.js';
import type { SettingsViewProps } from './SettingsView.js';

export function TavernCompatSettings({
  cards,
  presets,
  worldBooks,
  regexScripts,
  quickReplySets,
  globalVars,
  appPreferencesStore,
  tavernCompat,
  onUpdateTavernCompat,
  onAppPreferencesChanged,
}: SettingsViewProps) {
  const [prefs, setPrefs] = useState<TavernCompatPreferences>(
    tavernCompat ?? DEFAULT_TAVERN_COMPAT_PREFERENCES,
  );
  const [loaded, setLoaded] = useState(Boolean(tavernCompat));

  useEffect(() => {
    if (tavernCompat) {
      setPrefs(tavernCompat);
      setLoaded(true);
      return;
    }
    let alive = true;
    void appPreferencesStore.loadTavernCompat().then((next) => {
      if (!alive) return;
      setPrefs(next);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [appPreferencesStore, tavernCompat]);

  async function commit(patch: Partial<TavernCompatPreferences>) {
    const optimistic = { ...prefs, ...patch };
    setPrefs(optimistic);
    if (onUpdateTavernCompat) {
      const saved = await onUpdateTavernCompat(patch);
      setPrefs(saved);
    } else {
      const saved = await appPreferencesStore.saveTavernCompat(optimistic);
      setPrefs(saved);
    }
    onAppPreferencesChanged?.();
  }

  const globalPresetId = resolveGlobalPresetId(prefs, presets);

  const enabledWb = worldBooks.filter((w) => w.enabled).length;
  const enabledRx = regexScripts.filter((r) => !r.disabled).length;
  const enabledQr = quickReplySets.filter((q) => q.enabled).length;
  const varCount = Object.keys(globalVars).length;

  return (
    <div className="pref-groups" data-testid="tavern-compat-section">
      <section className="pref-card pref-stack">
        <h3>酒馆生态资产概览</h3>
        <div className="pref-metric-grid">
          <div className="pref-metric-cell">
            <strong>{cards.length}</strong>
            <small>角色卡（V1/V2/V3）</small>
          </div>
          <div className="pref-metric-cell">
            <strong>{presets.length}</strong>
            <small>对话预设</small>
          </div>
          <div className="pref-metric-cell">
            <strong>
              {enabledWb} / {worldBooks.length}
            </strong>
            <small>已启用世界书</small>
          </div>
          <div className="pref-metric-cell">
            <strong>
              {enabledRx} / {regexScripts.length}
            </strong>
            <small>已启用正则</small>
          </div>
          <div className="pref-metric-cell">
            <strong>
              {enabledQr} / {quickReplySets.length}
            </strong>
            <small>已启用快捷回复</small>
          </div>
          <div className="pref-metric-cell">
            <strong>{varCount}</strong>
            <small>全局变量</small>
          </div>
        </div>
        <p className="ub-muted">
          所有酒馆生态文件均实行宽容解析与未知字段原样透传，导入时自动剥离连接凭据，绝不拦截合法第三方扩展。
        </p>
      </section>

      <section className="pref-card pref-stack">
        <h3>全局对话预设与兼容策略</h3>
        <p className="ub-muted">
          对齐酒馆习惯：以下预设与开关为<strong>全局生效</strong>，改动后立即同步所有已有故事与新开故事，无需逐局重复配置。
        </p>
        {presets.length > 0 && (
          <label className="pref-field">
            <span>当前全局对话预设</span>
            <select
              className="ub-select"
              data-testid="select-compat-global-preset"
              disabled={!loaded}
              value={globalPresetId}
              onChange={(e) => void commit({ activePresetId: e.target.value })}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="pref-switch-list">
          <FolioSwitch
            checked={prefs.defaultPureTavernMode}
            disabled={!loaded}
            testId="switch-default-pure-tavern"
            label="纯酒馆模式（全局）"
            description="开启后所有故事 100% 尊重原版预设、角色卡、世界书与提示词顺序，自动旁路所有未完特色增强，不注入额外系统指令。"
            onChange={(defaultPureTavernMode) =>
              void commit({ defaultPureTavernMode })
            }
          />
        </div>

        {prefs.defaultPureTavernMode ? (
          <p className="ub-muted" data-testid="compat-pure-collapsed-note">
            纯酒馆模式已开启，未完增强默认已暂停。关闭后可单独调节召回、记忆、人物档案与因果骰。
          </p>
        ) : (
        <div className="pref-rule">
          <div className="pref-switch-grid-2">
            <FolioSwitch
              checked={prefs.defaultCanonRecall}
              disabled={!loaded}
              testId="switch-default-canon-recall"
              label="原著防剧透双跳召回"
              description="从书架开局时，严格按已读水位召回原著细节，绝不泄露未读章节。"
              onChange={(defaultCanonRecall) => void commit({ defaultCanonRecall })}
            />
            <FolioSwitch
              checked={prefs.defaultMemoryLedger}
              disabled={!loaded}
              testId="switch-default-memory-ledger"
              label="分支连续记忆账本"
              description="正文先落盘、派生记忆独立提交，切换分支时记忆与事实自动隔离。"
              onChange={(defaultMemoryLedger) => void commit({ defaultMemoryLedger })}
            />
            <FolioSwitch
              checked={prefs.defaultCastDossier}
              disabled={!loaded}
              testId="switch-default-cast-dossier"
              label="通用世界观角色档案与外貌锁"
              description="维护在场人物认知边界与外貌穿搭锁定，保持零 OOC 一致性。"
              onChange={(defaultCastDossier) => void commit({ defaultCastDossier })}
            />
            <FolioSwitch
              checked={prefs.defaultFateDice}
              disabled={!loaded}
              testId="switch-default-fate-dice"
              label="无相 3D 因果骰（全局）"
              description="关键抉择时单次合并检定（零额外模型请求），日常过渡保持静默；气运值仍随每局主角成长保留。"
              onChange={(defaultFateDice) => void commit({ defaultFateDice })}
            />
          </div>
        </div>
        )}
      </section>

      <div className="pref-note pref-private">
        <Ink name="lock" size={20} />
        <span>
          API Key 原文永不进入前端 JS，仅由原生密钥库（Keychain / KeyStore）与本地代理按域名绑定注入请求头；
          第三方酒馆前端卡片采用与原版酒馆一致的同进程兼容模式（<code>allow-scripts allow-same-origin</code>），并默认虚拟化存储与拦截误访问。
        </span>
      </div>
    </div>
  );
}
