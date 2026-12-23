import { useEffect, useState } from 'react';
import {
  DEFAULT_TAVERN_COMPAT_PREFERENCES,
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
  onAppPreferencesChanged,
}: SettingsViewProps) {
  const [prefs, setPrefs] = useState<TavernCompatPreferences>(DEFAULT_TAVERN_COMPAT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void appPreferencesStore.loadTavernCompat().then((next) => {
      if (!alive) return;
      setPrefs(next);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [appPreferencesStore]);

  async function commit(next: TavernCompatPreferences) {
    setPrefs(next);
    const saved = await appPreferencesStore.saveTavernCompat(next);
    setPrefs(saved);
    onAppPreferencesChanged?.();
  }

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
        <h3>新局默认兼容策略</h3>
        <div className="pref-switch-list">
          <FolioSwitch
            checked={prefs.defaultPureTavernMode}
            disabled={!loaded}
            testId="switch-default-pure-tavern"
            label="新局默认开启「纯酒馆模式」"
            description="开启后 100% 尊重原版预设、角色卡、世界书与提示词顺序，自动旁路所有未完特色增强，不注入任何额外系统指令。"
            onChange={(defaultPureTavernMode) =>
              void commit({ ...prefs, defaultPureTavernMode })
            }
          />
        </div>

        <div className="pref-rule">
          <div className="pref-switch-list">
            <FolioSwitch
              checked={prefs.defaultCanonRecall}
              disabled={!loaded || prefs.defaultPureTavernMode}
              testId="switch-default-canon-recall"
              label="原著防剧透双跳召回"
              description="从书架开局时，严格按已读水位召回原著细节，绝不泄露未读章节。"
              onChange={(defaultCanonRecall) => void commit({ ...prefs, defaultCanonRecall })}
            />
            <FolioSwitch
              checked={prefs.defaultMemoryLedger}
              disabled={!loaded || prefs.defaultPureTavernMode}
              testId="switch-default-memory-ledger"
              label="分支连续记忆账本"
              description="正文先落盘、派生记忆独立提交，切换分支时记忆与事实自动隔离。"
              onChange={(defaultMemoryLedger) => void commit({ ...prefs, defaultMemoryLedger })}
            />
            <FolioSwitch
              checked={prefs.defaultCastDossier}
              disabled={!loaded || prefs.defaultPureTavernMode}
              testId="switch-default-cast-dossier"
              label="通用世界观角色档案与外貌锁"
              description="维护在场人物认知边界与外貌穿搭锁定，保持零 OOC 一致性。"
              onChange={(defaultCastDossier) => void commit({ ...prefs, defaultCastDossier })}
            />
            <FolioSwitch
              checked={prefs.defaultFateDice}
              disabled={!loaded || prefs.defaultPureTavernMode}
              testId="switch-default-fate-dice"
              label="新局默认开启无相 3D 因果骰"
              description="关键抉择时单次合并检定（零额外模型请求），日常过渡保持静默。"
              onChange={(defaultFateDice) => void commit({ ...prefs, defaultFateDice })}
            />
          </div>
        </div>
      </section>

      <div className="pref-note pref-private">
        <Ink name="lock" size={20} />
        <span>
          第三方酒馆 HTML/JS 前端卡片强制运行于无 <code>allow-same-origin</code> 的严格 CSP 沙盒 iframe
          中，仅经白名单桥同步草稿与本局变量，物理隔离主应用存储、文件系统与 API Key。
        </span>
      </div>
    </div>
  );
}
