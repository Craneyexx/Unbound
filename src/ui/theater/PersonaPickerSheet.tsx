/**
 * Stage 7B — Player Identity (Persona) Manager & Per-Session Quick Picker.
 *
 * Allows managing multiple player identities (`PersonaStore`) and binding one
 * to the current TheaterSession with a single tap (strictly isolated to this branch).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { StoragePort } from '@core/ports/index.js';
import {
  applyPersonaToSession,
  PersonaStore,
  unbindSessionPersona,
  type UserPersona,
} from '@core/theater/personaStore.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { Icon } from './StageUI.js';
import './cardBook.css';

export interface PersonaPickerSheetProps {
  storage: StoragePort;
  session: TheaterSession;
  onSaveSession: (next: TheaterSession) => Promise<void>;
}

export const PersonaPickerSheet: React.FC<PersonaPickerSheetProps> = ({
  storage,
  session,
  onSaveSession,
}) => {
  const store = useMemo(() => new PersonaStore(storage), [storage]);
  const [personas, setPersonas] = useState<UserPersona[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [appearance, setAppearance] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      setPersonas(await store.listPersonas());
    } catch {
      setError('身份库读取失败，请检查本机存储。');
    }
  }, [store]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const activePersona = personas.find((p) => p.id === session.activePersonaId) ?? null;

  const openCreateForm = (prefillFromSession = false) => {
    tactile.tap();
    setEditingId(null);
    setName(prefillFromSession ? session.userName.trim() : '');
    setTitle(prefillFromSession ? session.protagonistProfile?.identity ?? '' : '');
    setDescription(prefillFromSession ? session.persona.trim() : '');
    setAppearance(prefillFromSession ? session.protagonistProfile?.appearanceNote ?? '' : '');
    setIsDefault(personas.length === 0);
    setFormOpen(true);
    setError('');
  };

  const openEditForm = (persona: UserPersona) => {
    tactile.tap();
    setEditingId(persona.id);
    setName(persona.name);
    setTitle(persona.title);
    setDescription(persona.description);
    setAppearance(persona.appearance);
    setIsDefault(persona.isDefault);
    setFormOpen(true);
    setError('');
  };

  const handleSavePersona = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const saved = await store.savePersona({
        id: editingId ?? undefined,
        name,
        title,
        description,
        appearance,
        isDefault,
      });
      await reload();
      // If editing the currently bound persona, sync this session immediately
      if (session.activePersonaId === saved.id) {
        await onSaveSession(applyPersonaToSession(session, saved));
      }
      setFormOpen(false);
      setEditingId(null);
      tactile.confirm();
      setFeedback(`身份「${saved.name}」已保存。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '身份保存失败。');
    } finally {
      setBusy(false);
    }
  };

  const handleBindPersona = async (persona: UserPersona) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onSaveSession(applyPersonaToSession(session, persona));
      tactile.confirm();
      setFeedback(`本局已切换为身份「${persona.name}」，不影响其他存档分支。`);
    } catch {
      setError('切换本局身份失败，请检查本机空间。');
    } finally {
      setBusy(false);
    }
  };

  const handleUnbind = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onSaveSession(unbindSessionPersona(session));
      tactile.tap();
      setFeedback('已解除预设绑定，保留当前称呼与设定文字。');
    } catch {
      setError('操作失败，请重试。');
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (id: string) => {
    await store.setDefaultPersona(id);
    await reload();
    tactile.select();
  };

  const handleDeletePersona = async (persona: UserPersona) => {
    if (busy) return;
    setBusy(true);
    try {
      await store.deletePersona(persona.id);
      if (session.activePersonaId === persona.id) {
        await onSaveSession(unbindSessionPersona(session));
      }
      await reload();
      tactile.tap();
      setFeedback(`已移除身份「${persona.name}」。`);
    } catch {
      setError('删除身份失败，请重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cb-root" data-testid="persona-picker-sheet">
      {error && (
        <p className="cb-banner is-error" role="alert">
          {error}
        </p>
      )}
      {feedback && (
        <p className="cb-banner is-success" role="status" data-testid="persona-feedback">
          {feedback}
        </p>
      )}

      {/* Current Session Identity Summary */}
      <section className="cb-persona-current ub-yue-paper" data-testid="persona-current-summary">
        <div className="cb-persona-current-head">
          <div>
            <small>当前本局玩家身份</small>
            <strong data-testid="persona-current-name">{session.userName || '你'}</strong>
          </div>
          <span className={`cb-persona-tag ${activePersona ? 'is-bound' : ''}`}>
            {activePersona ? `已绑定 · ${activePersona.name}` : '本局独立设定'}
          </span>
        </div>
        {session.persona.trim() ? (
          <p className="cb-persona-desc">{session.persona}</p>
        ) : (
          <p className="cb-muted">尚未填写玩家设定（{'{{persona}}'} 为空）。可从下方快选或新建一套身份。</p>
        )}
        <div className="cb-persona-current-actions">
          <button
            type="button"
            className="ub-btn ub-btn-primary"
            data-testid="btn-persona-new"
            onClick={() => openCreateForm(false)}
          >
            <Icon name="plus" size={15} />
            新建身份
          </button>
          {!activePersona && (session.userName.trim() !== '你' || session.persona.trim()) && (
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              data-testid="btn-persona-save-current"
              onClick={() => openCreateForm(true)}
            >
              将本局存为预设
            </button>
          )}
          {activePersona && (
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              onClick={() => void handleUnbind()}
            >
              解除绑定
            </button>
          )}
        </div>
      </section>

      {/* Create / Edit Persona Form */}
      {formOpen && (
        <section className="cb-panel ub-yue-paper" data-testid="persona-editor-form">
          <div className="cb-panel-head">
            <h4>{editingId ? '编辑玩家身份' : '新建玩家身份（Persona）'}</h4>
            <small>用于替换提示词中的 {'{{user}}'} 与 {'{{persona}}'}</small>
          </div>
          <div className="cb-form-grid">
            <label>
              称呼 / 姓名
              <input
                className="ub-input"
                data-testid="input-persona-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：沈砚"
              />
            </label>
            <label>
              身份头衔
              <input
                className="ub-input"
                data-testid="input-persona-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：档案室值夜人"
              />
            </label>
            <label className="cb-form-full">
              外貌与气质（可选）
              <input
                className="ub-input"
                data-testid="input-persona-appearance"
                value={appearance}
                onChange={(e) => setAppearance(e.target.value)}
                placeholder="例如：黑框眼镜、深灰长风衣、提着旧铜灯"
              />
            </label>
            <label className="cb-form-full">
              人物简介与背景
              <textarea
                className="ub-textarea"
                data-testid="input-persona-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="写下你的性格、习惯、立场或随身物品…"
              />
            </label>
          </div>
          <label className="cb-checkbox-row">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            <span>设为默认玩家身份</span>
          </label>
          <div className="cb-editor-footer">
            <button
              type="button"
              className="ub-btn ub-btn-ghost"
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
              }}
            >
              取消
            </button>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-save-persona"
              disabled={busy || !name.trim()}
              onClick={() => void handleSavePersona()}
            >
              {busy ? '保存中…' : '保存身份'}
            </button>
          </div>
        </section>
      )}

      {/* Persona Library List */}
      <section className="cb-persona-list-section">
        <h4 className="cb-tpl-heading">我的身份库（{personas.length}）</h4>
        {personas.length === 0 ? (
          <p className="cb-muted">
            尚未创建多套身份。创建后可在不同故事局之间一键切换身份，互不串场。
          </p>
        ) : (
          <div className="cb-persona-list">
            {personas.map((item) => {
              const isCurrent = session.activePersonaId === item.id;
              return (
                <article
                  key={item.id}
                  className={`cb-persona-item ub-yue-paper ${isCurrent ? 'is-active' : ''}`}
                  data-testid="persona-list-item"
                  data-persona-name={item.name}
                >
                  <div className="cb-persona-item-top">
                    <div className="cb-persona-item-title">
                      <strong>{item.name}</strong>
                      {item.title && <span>{item.title}</span>}
                    </div>
                    <div className="cb-persona-badges">
                      {isCurrent && <span className="cb-persona-tag is-bound">本局生效</span>}
                      {item.isDefault && <span className="cb-persona-tag">默认</span>}
                    </div>
                  </div>
                  {(item.description || item.appearance) && (
                    <p className="cb-persona-desc">
                      {[item.description, item.appearance ? `外貌：${item.appearance}` : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  <div className="cb-persona-item-actions">
                    <button
                      type="button"
                      className={`ub-btn ${isCurrent ? 'ub-btn-ghost' : 'ub-btn-primary'}`}
                      data-testid="btn-apply-persona"
                      disabled={busy || isCurrent}
                      onClick={() => void handleBindPersona(item)}
                    >
                      {isCurrent ? '当前使用中' : '本局使用'}
                    </button>
                    {!item.isDefault && (
                      <button
                        type="button"
                        className="ub-btn ub-btn-ghost"
                        onClick={() => void handleSetDefault(item.id)}
                      >
                        设为默认
                      </button>
                    )}
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost"
                      onClick={() => openEditForm(item)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost cb-danger-text"
                      onClick={() => void handleDeletePersona(item)}
                    >
                      删除
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
