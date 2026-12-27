/**
 * Stage 7B — Quick Action Templates & User Favorites Sheet.
 *
 * Strictly local draft editing: selecting a template appends or replaces the draft
 * according to the explicit segmented mode selector, never triggers network sends
 * and never opens model settings.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { StoragePort } from '@core/ports/index.js';
import {
  ACTION_TEMPLATE_CATEGORY_LABELS,
  ActionTemplateStore,
  BUILT_IN_ACTION_TEMPLATES,
  suggestTemplateTitleFromDraft,
  type ActionTemplate,
  type ActionTemplateCategory,
  type ActionTemplateInsertMode,
} from '@core/theater/actionTemplates.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Icon } from './StageUI.js';
import './cardBook.css';

export interface ActionTemplatesSheetProps {
  storage: StoragePort;
  currentDraft: string;
  onInsertTemplate: (templateText: string, mode: ActionTemplateInsertMode) => void;
}

const BUILTIN_CATEGORIES: readonly ActionTemplateCategory[] = ['action', 'pacing', 'perspective'];

export const ActionTemplatesSheet: React.FC<ActionTemplatesSheetProps> = ({
  storage,
  currentDraft,
  onInsertTemplate,
}) => {
  const store = useMemo(() => new ActionTemplateStore(storage), [storage]);
  const [favorites, setFavorites] = useState<ActionTemplate[]>([]);
  const [mode, setMode] = useState<ActionTemplateInsertMode>('append');
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      setFavorites(await store.listFavorites());
    } catch {
      setError('常用收藏读取失败，内置模板仍可正常使用。');
    }
  }, [store]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleSaveFavorite = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await store.saveFavorite({ title, text });
      setTitle('');
      setText('');
      setAdding(false);
      await reload();
      tactile.confirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : '收藏保存失败，请检查本机存储。');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteFavorite = async (id: string) => {
    try {
      await store.deleteFavorite(id);
      await reload();
      tactile.tap();
    } catch {
      setError('删除失败，请重试。');
    }
  };

  const openSaveCurrentDraft = () => {
    const trimmed = currentDraft.trim();
    if (!trimmed) return;
    tactile.tap();
    setTitle(suggestTemplateTitleFromDraft(trimmed));
    setText(trimmed);
    setAdding(true);
    setError('');
  };

  const renderSection = (
    heading: string,
    items: readonly ActionTemplate[],
    deletable: boolean,
  ) => (
    <section key={heading} className="cb-tpl-section">
      <h4 className="cb-tpl-heading">{heading}</h4>
      <div className="cb-tpl-list">
        {items.map((item) => (
          <div
            key={item.id}
            className="cb-tpl-row ub-yue-paper"
            data-testid={deletable ? 'template-favorite-item' : 'template-builtin-item'}
          >
            <button
              type="button"
              className="cb-tpl-apply"
              data-testid={`btn-apply-template-${item.id}`}
              onClick={() => {
                tactile.select();
                onInsertTemplate(item.text, mode);
              }}
            >
              <strong>{item.title}</strong>
              <span>{item.text}</span>
            </button>
            {deletable && (
              <button
                type="button"
                className="cb-tpl-del"
                data-testid="btn-delete-template-favorite"
                aria-label={`删除收藏「${item.title}」`}
                onClick={() => void handleDeleteFavorite(item.id)}
              >
                <Icon name="close" size={15} />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <div className="cb-root" data-testid="action-templates-sheet">
      <div className="cb-tpl-mode-row">
        <SlidingSegmented
          label="模板插入方式"
          value={mode}
          onChange={(next) => {
            tactile.select();
            setMode(next);
          }}
          options={[
            { value: 'append', label: '追加到草稿末尾', testId: 'btn-tpl-mode-append' },
            { value: 'replace', label: '替换当前草稿', testId: 'btn-tpl-mode-replace' },
          ]}
        />
      </div>

      {error && (
        <p className="cb-banner is-error" role="alert">
          {error}
        </p>
      )}

      <div className="cb-tpl-quick-actions">
        {currentDraft.trim().length > 0 && (
          <button
            type="button"
            className="cb-tpl-save-draft-btn"
            data-testid="btn-save-draft-as-template"
            onClick={openSaveCurrentDraft}
          >
            <Icon name="spark" size={15} />
            将当前草稿存为常用收藏
          </button>
        )}
        <button
          type="button"
          className="ub-btn ub-btn-ghost"
          data-testid="btn-toggle-new-template"
          onClick={() => {
            tactile.tap();
            setAdding((prev) => !prev);
            setError('');
          }}
        >
          <Icon name={adding ? 'close' : 'plus'} size={15} />
          {adding ? '收起新建' : '新建常用收藏'}
        </button>
      </div>

      {adding && (
        <div className="cb-panel ub-yue-paper" data-testid="template-create-form">
          <div className="cb-form-grid">
            <label className="cb-form-full">
              短标题
              <input
                className="ub-input"
                data-testid="input-template-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：暗中观察退路"
              />
            </label>
            <label className="cb-form-full">
              指令或行动模板内容
              <textarea
                className="ub-textarea"
                data-testid="input-template-text"
                rows={3}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="写下可复用的动作、对话腔调或叙事节奏指令…"
              />
            </label>
          </div>
          <div className="cb-editor-footer">
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              onClick={() => setAdding(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-confirm-save-template"
              disabled={saving || !title.trim() || !text.trim()}
              onClick={() => void handleSaveFavorite()}
            >
              {saving ? '保存中…' : '保存收藏'}
            </button>
          </div>
        </div>
      )}

      {favorites.length > 0 &&
        renderSection(ACTION_TEMPLATE_CATEGORY_LABELS.favorite, favorites, true)}

      {BUILTIN_CATEGORIES.map((category) => {
        const items = BUILT_IN_ACTION_TEMPLATES.filter((t) => t.category === category);
        return renderSection(ACTION_TEMPLATE_CATEGORY_LABELS[category], items, false);
      })}
    </div>
  );
};
