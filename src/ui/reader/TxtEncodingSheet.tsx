import React, { useEffect, useRef } from 'react';
import { SUPPORTED_TXT_ENCODINGS } from '@core/books/txtParser.js';
import { useSheetDragDismiss } from '@ui/components/primitives/index.js';

interface TxtEncodingSheetProps {
  currentEncoding: string;
  sampleExcerpt: string;
  notice: string | null;
  onSelectEncoding: (encoding: string) => void;
  onClose: () => void;
}

const ENCODING_OPTIONS: Array<{ value: string; label: string; desc: string }> = [
  { value: 'auto', label: '自动识别', desc: '优先 UTF-8 / GB18030 智能判定' },
  { value: 'utf-8', label: 'UTF-8', desc: '现代通用中文与多语种编码' },
  { value: 'gb18030', label: 'GB18030 / GBK', desc: '简体中文经典旧档（最常见防乱码）' },
  { value: 'big5', label: 'Big5', desc: '繁体中文旧档编码' },
  { value: 'utf-16le', label: 'UTF-16LE', desc: 'Windows 记事本 Unicode 旧档' },
  { value: 'utf-16be', label: 'UTF-16BE', desc: '大端序 Unicode 文本旧档' },
  { value: 'shift-jis', label: 'Shift-JIS', desc: '日文原版小说文本编码' },
];

export const TxtEncodingSheet: React.FC<TxtEncodingSheetProps> = ({
  currentEncoding,
  sampleExcerpt,
  notice,
  onSelectEncoding,
  onClose,
}) => {
  const normalizedValue = SUPPORTED_TXT_ENCODINGS.includes(
    currentEncoding as (typeof SUPPORTED_TXT_ENCODINGS)[number],
  )
    ? currentEncoding
    : 'auto';

  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const drag = useSheetDragDismiss({
    onDismiss: onClose,
    scrollContainerRef: bodyScrollRef,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="ub-rd-sheet-backdrop"
      style={{ opacity: drag.backdropOpacity }}
      role="dialog"
      aria-modal="true"
      aria-label="TXT 文本编码切换"
      data-testid="txt-encoding-sheet"
      onClick={onClose}
    >
      <div
        className="ub-rd-sheet ub-rd-sheet-compact"
        style={drag.sheetStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ub-sheet-drag-zone" {...drag.dragHandlers}>
          <div className="ub-rd-sheet-handle ub-sheet-handle" aria-hidden="true" />
          <header className="ub-rd-sheet-header">
            <div>
              <h3 className="ub-rd-sheet-title">TXT 文本编码</h3>
              <p className="ub-rd-sheet-sub">
                当前生效：<span className="ub-mono">{currentEncoding}</span> · 切换编码自动保留当前章节
              </p>
            </div>
            <button
              type="button"
              className="ub-rd-done-btn"
              data-testid="btn-close-encoding-sheet"
              onClick={onClose}
            >
              完成
            </button>
          </header>
        </div>

        <div className="ub-rd-sheet-body" ref={bodyScrollRef}>
          {/* Live decoded excerpt preview so user spots garbled text at a glance */}
          <div className="ub-rd-encoding-preview" data-testid="txt-encoding-preview">
            <span className="ub-rd-encoding-preview-label">当前解码样张</span>
            <p className="ub-rd-encoding-preview-text">
              {sampleExcerpt || '（当前章节暂无可预览文字）'}
            </p>
          </div>

          {notice && (
            <p className="ub-rd-notice-line" data-testid="txt-encoding-notice">
              {notice}
            </p>
          )}

          <div className="ub-rd-encoding-grid" role="radiogroup" aria-label="选择文本编码">
            {ENCODING_OPTIONS.map((opt) => {
              const selected = normalizedValue === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`ub-rd-encoding-card ${selected ? 'is-selected' : ''}`}
                  data-testid={`encoding-opt-${opt.value}`}
                  onClick={() => onSelectEncoding(opt.value)}
                >
                  <div className="ub-rd-encoding-card-head">
                    <strong>{opt.label}</strong>
                    {selected && <span className="ub-rd-encoding-check">当前</span>}
                  </div>
                  <span className="ub-rd-encoding-card-desc">{opt.desc}</span>
                </button>
              );
            })}
          </div>

          {/* Native select mirror for accessibility & quick keyboard switching */}
          <label className="ub-rd-encoding-select-wrap" data-testid="txt-encoding-box">
            <span>快速下拉选择编码</span>
            <select
              className="ub-rd-encoding-select"
              data-testid="select-txt-encoding"
              value={normalizedValue}
              onChange={(e) => onSelectEncoding(e.target.value)}
            >
              {ENCODING_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}（{opt.desc}）
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </div>
  );
};
