/**
 * CinemaRetakeSheet (Stage 7C) — 6-Mode Directed Retake Controls with Multi-Style Swatch Strip,
 * Anti-Face-Swap Identity Locking, and Alternate Moment Picker.
 */

import React from 'react';
import {
  CINEMA_RETAKE_ACTION_META,
  type CinemaGalleryStore,
  type CinemaRetakeAction,
  type CinemaShotRecord,
} from '@core/theater/cinemaDirector.js';
import type { ImageStylePreset } from '@core/theater/imageStylePresets.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { ShotPicture } from './CinemaMedia.js';
import './cinema7c.css';

export interface CinemaRetakeSheetProps {
  original: CinemaShotRecord;
  store: CinemaGalleryStore;
  action: CinemaRetakeAction;
  onActionChange: (next: CinemaRetakeAction) => void;
  stylePresets: readonly ImageStylePreset[];
  selectedStyleId: string;
  onSelectStyleId: (id: string) => void;
  note: string;
  onNoteChange: (val: string) => void;
  momentExcerpts: readonly string[];
  selectedMomentIndex: number;
  onSelectMomentIndex: (idx: number) => void;
  appliedVisualNames: readonly string[];
  sceneAdaptedNames: readonly string[];
  appliedWorldLabel: string | null;
  busy: boolean;
}

const RETAKE_ACTIONS: readonly CinemaRetakeAction[] = [
  'recompose',
  'style',
  'correctIdentity',
  'moment',
  'firstPerson',
  'custom',
];

export const CinemaRetakeSheet: React.FC<CinemaRetakeSheetProps> = ({
  original,
  store,
  action,
  onActionChange,
  stylePresets,
  selectedStyleId,
  onSelectStyleId,
  note,
  onNoteChange,
  momentExcerpts,
  selectedMomentIndex,
  onSelectMomentIndex,
  appliedVisualNames,
  sceneAdaptedNames,
  appliedWorldLabel,
  busy,
}) => {
  return (
    <div className="ub-7c-stack" data-testid="cinema-retake-directed-panel">
      <div className="ub-cin-retake">
        <ShotPicture shot={original} store={store} />
        <div className="ub-7c-stack" style={{ gap: 6 }}>
          <h3 className="ub-7c-heading">导演，请再拍一条</h3>
          <p className="ub-7c-muted">
            原图保留在版本列表，正文与进度不受影响。选择定向重拍方式，按需切换画风或强化辨识核防换脸。
          </p>
          <div className="ub-img-tag-anchors">
            {appliedWorldLabel && <span className="ub-7c-pill">世界观：{appliedWorldLabel}</span>}
            {appliedVisualNames.map((name) => (
              <span key={name} className="ub-7c-pill">
                防换脸锁定：{name}
              </span>
            ))}
            {sceneAdaptedNames.map((name) => (
              <span key={name} className="ub-7c-pill is-warm">
                装束随剧情：{name}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="ub-7c-stack" style={{ gap: 6 }}>
        <span className="ub-7c-kicker">定向重拍方式</span>
        <div className="ub-7c-retake-grid" role="group" aria-label="定向重拍方式">
          {RETAKE_ACTIONS.map((mode) => {
            const meta = CINEMA_RETAKE_ACTION_META[mode];
            const active = action === mode;
            return (
              <button
                key={mode}
                type="button"
                className="ub-7c-retake-mode"
                data-testid={`retake-action-${mode}`}
                aria-pressed={active}
                disabled={busy}
                onClick={() => {
                  tactile.select();
                  onActionChange(mode);
                }}
              >
                <strong>{meta.label}</strong>
                <small>{meta.hint}</small>
              </button>
            );
          })}
        </div>
      </div>

      <div className="ub-7c-stack" style={{ gap: 6 }}>
        <span className="ub-7c-kicker">本次画风预设（切换自动去重，不叠加旧画风词）</span>
        <div className="ub-7c-style-strip" role="group" aria-label="重拍画风选择">
          {stylePresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="ub-7c-style-chip"
              data-testid={`retake-style-chip-${preset.id}`}
              aria-pressed={selectedStyleId === preset.id}
              disabled={busy}
              onClick={() => {
                tactile.select();
                onSelectStyleId(preset.id);
              }}
            >
              <span
                className="ub-7c-swatch-dot"
                style={{
                  background: `linear-gradient(135deg, ${preset.swatch[0]}, ${preset.swatch[1]})`,
                }}
                aria-hidden="true"
              />
              {preset.name}
            </button>
          ))}
        </div>
      </div>

      {action === 'moment' && (
        <div className="ub-7c-card" data-testid="retake-moment-picker">
          <span className="ub-7c-kicker">从本幕正文另选瞬间</span>
          {momentExcerpts.length > 0 ? (
            <>
              <select
                className="ub-select"
                data-testid="select-retake-moment"
                disabled={busy}
                value={Math.min(selectedMomentIndex, momentExcerpts.length - 1)}
                onChange={(e) => onSelectMomentIndex(Number(e.target.value))}
              >
                {momentExcerpts.map((excerpt, idx) => (
                  <option key={idx} value={idx}>
                    第 {idx + 1} 段 · {excerpt.slice(0, 28)}
                    {excerpt.length > 28 ? '…' : ''}
                  </option>
                ))}
              </select>
              <p className="ub-7c-muted">
                {momentExcerpts[Math.min(selectedMomentIndex, momentExcerpts.length - 1)]}
              </p>
            </>
          ) : (
            <p className="ub-7c-muted">本幕暂无其他分段可选，可切至「自由导演微调」描述画面。</p>
          )}
        </div>
      )}

      <label className="ub-7c-field">
        导演补充说明（可选）
        <textarea
          className="ub-textarea"
          rows={2}
          value={note}
          disabled={busy}
          data-testid="input-retake-note"
          onChange={(e) => onNoteChange(e.target.value)}
          placeholder={
            action === 'firstPerson'
              ? '可填观察者视角或希望主体注视的方向'
              : action === 'correctIdentity'
                ? '可补充需要重点纠正的发饰、眼神或面部特征'
                : '例如：让雨夜烛火侧逆光更柔和，拉远半步交代廊桥纵深'
          }
        />
      </label>
    </div>
  );
};
