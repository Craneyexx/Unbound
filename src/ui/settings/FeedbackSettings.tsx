import { useState } from 'react';
import { FolioSwitch, SlidingSegmented } from '@ui/components/primitives/index.js';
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
      <section className="pref-card pref-stack" data-testid="feedback-3d-mode-section">
        <div className="pref-split">
          <h3>3D 空间表现</h3>
          <span className="ub-badge">
            {prefs.sanctuary3dMode === 'full' ? '精雕 3D' : '轻量静雅'}
          </span>
        </div>
        <SlidingSegmented
          label="3D 空间表现档位"
          value={prefs.sanctuary3dMode}
          onChange={(next) => updatePrefs({ sanctuary3dMode: next })}
          options={[
            {
              value: 'full',
              label: '精雕 3D（默认）',
              testId: 'sanctuary-3d-mode-full',
            },
            {
              value: 'lite',
              label: '轻量静雅（0 WebGL）',
              testId: 'sanctuary-3d-mode-lite',
            },
          ]}
        />
        <p className="ub-muted">
          共享单 WebGL 殿堂引擎仅在交互与转场时唤醒 60fps，静止后自动停帧休眠。开启「减少动态效果」时亦会自动降级为 2.5D 高光态。
        </p>
      </section>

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

        <div className="pref-switch-grid-2">
          <FolioSwitch
            checked={prefs.hapticsEnabled}
            onChange={(next) => updatePrefs({ hapticsEnabled: next })}
            label="真机触感反馈（Haptics）"
            description="书签切换、手牌扫动与 3D 因果骰撞击时调用本机线性马达。"
            testId="switch-haptics"
          />
          <FolioSwitch
            checked={prefs.soundEnabled}
            onChange={(next) => updatePrefs({ soundEnabled: next })}
            label="程序化拟物微音效"
            description="实时合成纸页轻摩擦与木石清敲，零音频包体积，空闲自动释放。"
            testId="switch-sound"
          />
          <FolioSwitch
            checked={prefs.reducedMotion}
            onChange={(next) => updatePrefs({ reducedMotion: next })}
            label="减少动态效果（无障碍降级）"
            description="关闭过渡动画并切至 2D 静雅模式，同步尊重系统设置。"
            testId="switch-reduced-motion"
          />
        </div>

        <div className="pref-audition-strip" role="group" aria-label="轻音试音">
          <span className="pref-audition-label">试音</span>
          <button
            type="button"
            className="pref-audition-pill"
            data-testid="audition-page"
            onClick={() => audition('展卷翻页', () => tactile.page())}
          >
            翻页
          </button>
          <button
            type="button"
            className="pref-audition-pill"
            data-testid="audition-card"
            onClick={() => audition('手牌翻面', () => tactile.cardFlip())}
          >
            翻牌
          </button>
          <button
            type="button"
            className="pref-audition-pill"
            data-testid="audition-dice-soft"
            onClick={() => audition('因果骰落定 · 轻敲', () => tactile.impact(0.28))}
          >
            轻敲
          </button>
          <button
            type="button"
            className="pref-audition-pill"
            data-testid="audition-dice-hard"
            onClick={() => audition('因果骰撞桌 · 重击', () => tactile.impact(0.92))}
          >
            重掷
          </button>
        </div>
        {lastSample !== '轻触下方器物试音台，感受本机声震联动。' && (
          <small className="ub-muted" role="status">
            {lastSample}
          </small>
        )}
      </section>
    </div>
  );
}
