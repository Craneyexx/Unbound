import { useState } from 'react';
import { FolioSwitch } from '@ui/components/primitives/index.js';
import { tactile, useFeedback } from '@ui/feedback/tactileFeedback.js';
import { Ink } from './SettingsTools.js';

export function FeedbackSettings() {
  const { prefs, updatePrefs } = useFeedback();
  const [lastSample, setLastSample] = useState('轻触下方器物试音台，感受本机声震联动。');

  function audition(label: string, fn: () => void) {
    fn();
    setLastSample(`已触发「${label}」`);
  }

  return (
    <div className="pref-groups" data-testid="feedback-studio-section">
      <section className="pref-card pref-stack" data-testid="feedback-settings-section">
        <div className="pref-split">
          <h3>触感与拟物微音效</h3>
          <button
            type="button"
            className="pref-quiet"
            data-testid="btn-preview-foley"
            onClick={() => audition('因果骰撞击 · 中速', () => tactile.impact(0.68))}
          >
            <Ink name="volume" size={16} />
            试听轻音
          </button>
        </div>

        <div className="pref-switch-list">
          <FolioSwitch
            checked={prefs.hapticsEnabled}
            onChange={(next) => updatePrefs({ hapticsEnabled: next })}
            label="真机触感反馈（Haptics）"
            description="在书签切换、手牌扫动、开关拨动与 3D 因果骰撞击时调用本机线性马达 / Taptic Engine。"
            testId="switch-haptics"
          />
          <FolioSwitch
            checked={prefs.soundEnabled}
            onChange={(next) => updatePrefs({ soundEnabled: next })}
            label="程序化拟物微音效"
            description="基于 Web Audio API 实时合成纸页轻摩擦、木石清敲与手牌拂过微声，零音频包体积，空闲 650ms 自动释放音频上下文。"
            testId="switch-sound"
          />
          <FolioSwitch
            checked={prefs.reducedMotion}
            onChange={(next) => updatePrefs({ reducedMotion: next })}
            label="减少动态效果（无障碍降级）"
            description="关闭弹簧滑移、展卷过渡与 3D WebGL 抛掷动画（因果骰自动无报错切至 2D 几何印章），并同步尊重系统设置。"
            testId="switch-reduced-motion"
          />
        </div>
      </section>

      <section className="pref-card pref-stack">
        <h3>实体器物试音台</h3>
        <p className="ub-muted" role="status">
          {lastSample}
        </p>
        <div className="pref-audition-grid">
          <button
            type="button"
            className="pref-audition-btn"
            data-testid="audition-page"
            onClick={() => audition('展卷翻页', () => tactile.page())}
          >
            <strong>展卷翻页</strong>
            <small>纸页轻拂</small>
          </button>
          <button
            type="button"
            className="pref-audition-btn"
            data-testid="audition-card"
            onClick={() => audition('手牌翻面', () => tactile.cardFlip())}
          >
            <strong>手牌翻面</strong>
            <small>厚卡轻折</small>
          </button>
          <button
            type="button"
            className="pref-audition-btn"
            data-testid="audition-dice-soft"
            onClick={() => audition('因果骰落定 · 轻敲', () => tactile.impact(0.28))}
          >
            <strong>细碎停稳</strong>
            <small>低速轻敲</small>
          </button>
          <button
            type="button"
            className="pref-audition-btn"
            data-testid="audition-dice-hard"
            onClick={() => audition('因果骰撞桌 · 重击', () => tactile.impact(0.92))}
          >
            <strong>重掷落桌</strong>
            <small>高速闷响</small>
          </button>
        </div>
      </section>
    </div>
  );
}
