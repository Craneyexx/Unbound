/**
 * VisualAnchorSheet (Stage 7C) — World Visual Anchor, Multi-Style Preset Studio &
 * Anti-Face-Swap Layered Character Visual Sheet Manager.
 */

import React, { useEffect, useMemo, useState } from 'react';
import type { StoragePort } from '@core/ports/index.js';
import {
  BUILTIN_IMAGE_STYLE_PRESETS,
  createCustomImageStylePreset,
  ImageStylePresetStore,
  type ImagePromptLanguage,
  type ImageStylePreset,
} from '@core/theater/imageStylePresets.js';
import {
  applyLayeredVisualConsistency,
  computeVisualIdentityFingerprint,
  DEFAULT_WORLD_VISUAL_PROFILE,
  inferWorldVisualGenre,
  projectSessionVisualSheets,
  WEAPON_CARRY_MODE_META,
  WORLD_VISUAL_GENRES,
  type CharacterVisualSheet,
  type WeaponCarryMode,
  type WorldVisualGenre,
  type WorldVisualProfile,
} from '@core/theater/visualConsistency.js';
import { DEFAULT_CINEMA_CONFIG } from '@core/theater/cinemaDirector.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { SlidingSegmented } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import './cinema7c.css';

export interface VisualAnchorSheetProps {
  storage: StoragePort;
  session: TheaterSession;
  onSaveSession: (session: TheaterSession) => Promise<void>;
  onStylePresetsChanged?: () => void;
}

type AnchorTab = 'styleWorld' | 'characters';

export const VisualAnchorSheet: React.FC<VisualAnchorSheetProps> = ({
  storage,
  session,
  onSaveSession,
  onStylePresetsChanged,
}) => {
  const styleStore = useMemo(() => new ImageStylePresetStore(storage), [storage]);
  const [tab, setTab] = useState<AnchorTab>('styleWorld');
  const [presets, setPresets] = useState<ImageStylePreset[]>([...BUILTIN_IMAGE_STYLE_PRESETS]);
  const [selectedStyleId, setSelectedStyleId] = useState<string>(
    session.cinemaConfig?.stylePresetId ?? 'default',
  );
  const [promptLanguage, setPromptLanguage] = useState<ImagePromptLanguage>(
    session.cinemaConfig?.promptLanguage ?? 'zh',
  );
  const [worldProfile, setWorldProfile] = useState<WorldVisualProfile>(
    session.worldVisualProfile ??
      session.cinemaConfig?.worldVisualProfile ?? { ...DEFAULT_WORLD_VISUAL_PROFILE },
  );
  const [sheets, setSheets] = useState<CharacterVisualSheet[]>(() =>
    projectSessionVisualSheets({
      userName: session.userName,
      protagonistProfile: session.protagonistProfile,
      castDossiers: session.castDossiers,
      storedSheets: session.visualSheets,
    }),
  );

  // Custom style creation state
  const [creatingStyle, setCreatingStyle] = useState(false);
  const [newStyleName, setNewStyleName] = useState('');
  const [newStyleSubtitle, setNewStyleSubtitle] = useState('');
  const [newStyleZh, setNewStyleZh] = useState('');
  const [newStyleEn, setNewStyleEn] = useState('');

  // Quick layered consistency test preview & progressive disclosure toggles
  const [testPrompt, setTestPrompt] = useState('');
  const [showAllStyles, setShowAllStyles] = useState(false);
  const [editingSheetIds, setEditingSheetIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let alive = true;
    void styleStore.listAllPresets().then((list) => {
      if (alive) setPresets(list);
    });
    return () => {
      alive = false;
    };
  }, [styleStore]);

  const inferredGenre = useMemo(
    () =>
      inferWorldVisualGenre(
        session.canon?.bookTitle ?? session.title,
        session.canon?.excerpt ?? session.messages[0]?.content ?? '',
      ),
    [session.canon, session.messages, session.title],
  );

  const activePreset = useMemo(
    () => presets.find((p) => p.id === selectedStyleId) ?? presets[0],
    [presets, selectedStyleId],
  );

  const previewResult = useMemo(() => {
    const sample =
      testPrompt.trim() ||
      (sheets[0] ? `${sheets[0].name}换上夜行衣在茶楼安静饮茶` : '');
    if (!sample) return null;
    return applyLayeredVisualConsistency(sample, sheets, {
      language: promptLanguage,
      stylePreset: activePreset,
    });
  }, [activePreset, promptLanguage, sheets, testPrompt]);

  async function saveAll(
    nextStyleId = selectedStyleId,
    nextLang = promptLanguage,
    nextWorld = worldProfile,
    nextSheets = sheets,
    feedback = '已保存本局视觉锚点与画风预设。',
  ) {
    if (saving) return;
    setSaving(true);
    setNotice('');
    try {
      await styleStore.setSelectedStyleId(nextStyleId);
      const baseCinema = { ...DEFAULT_CINEMA_CONFIG, ...session.cinemaConfig };
      await onSaveSession({
        ...session,
        worldVisualProfile: nextWorld,
        visualSheets: nextSheets,
        cinemaConfig: {
          ...baseCinema,
          stylePresetId: nextStyleId,
          promptLanguage: nextLang,
          worldVisualProfile: nextWorld,
        },
      });
      onStylePresetsChanged?.();
      setNotice(feedback);
    } catch {
      setNotice('保存未能完成，请检查本机存储空间。');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateCustomStyle() {
    try {
      const created = createCustomImageStylePreset({
        name: newStyleName,
        subtitle: newStyleSubtitle,
        promptTokens: newStyleEn || newStyleZh,
        chinesePromptTokens: newStyleZh || newStyleEn,
      });
      await styleStore.saveCustomPreset(created);
      const refreshed = await styleStore.listAllPresets();
      setPresets(refreshed);
      setSelectedStyleId(created.id);
      setCreatingStyle(false);
      setNewStyleName('');
      setNewStyleSubtitle('');
      setNewStyleZh('');
      setNewStyleEn('');
      onStylePresetsChanged?.();
      await saveAll(created.id, promptLanguage, worldProfile, sheets, `已创建并选用「${created.name}」。`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '自定义画风保存失败。');
    }
  }

  async function handleDeleteCustomStyle(id: string) {
    await styleStore.deleteCustomPreset(id);
    const refreshed = await styleStore.listAllPresets();
    setPresets(refreshed);
    const nextId = selectedStyleId === id ? 'default' : selectedStyleId;
    setSelectedStyleId(nextId);
    onStylePresetsChanged?.();
    await saveAll(nextId, promptLanguage, worldProfile, sheets, '已删除自定义画风。');
  }

  function updateSheet(id: string, patch: Partial<CharacterVisualSheet>) {
    setSheets((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch, updatedAt: Date.now() } : item)),
    );
    setNotice('');
  }

  function addManualVisualSheet() {
    const created: CharacterVisualSheet = {
      id: `vis_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: '新人物锚点',
      aliases: [],
      isProtagonist: false,
      appearanceTokens: '',
      outfitTokens: '',
      weaponAndPropsTokens: '',
      allowSceneOutfitOverride: true,
      weaponCarryMode: 'contextual',
      locked: true,
      updatedAt: Date.now(),
    };
    setSheets((prev) => [...prev, created]);
    setEditingSheetIds((prev) => ({ ...prev, [created.id]: true }));
    tactile.tap();
  }

  const builtIns = presets.filter((p) => p.isBuiltIn);
  const customs = presets.filter((p) => !p.isBuiltIn);
  const visibleBuiltIns = useMemo(() => {
    if (showAllStyles || builtIns.length <= 6) return builtIns;
    const base = builtIns.slice(0, 6);
    const activeBuiltIn = builtIns.find((p) => p.id === selectedStyleId);
    if (activeBuiltIn && !base.some((p) => p.id === activeBuiltIn.id)) {
      return [...base.slice(0, 5), activeBuiltIn];
    }
    return base;
  }, [builtIns, selectedStyleId, showAllStyles]);

  return (
    <div className="ub-7c-stack" data-testid="visual-anchor-sheet">
      <SlidingSegmented<AnchorTab>
        label="视觉锚点与画风分栏"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'styleWorld', label: '画风与世界观', testId: 'visual-tab-style-world' },
          {
            value: 'characters',
            label: `防换脸锚点 (${sheets.length})`,
            testId: 'visual-tab-characters',
          },
        ]}
      />

      {tab === 'styleWorld' && (
        <>
          <section className="ub-7c-card" data-testid="world-visual-anchor-card">
            <div className="ub-7c-row">
              <div>
                <span className="ub-7c-kicker">世界观视觉锚点</span>
                <h3 className="ub-7c-heading">统一时代服饰、建筑与光影氛围</h3>
              </div>
              <span className="ub-7c-pill">
                自动推断：{WORLD_VISUAL_GENRES[inferredGenre].label}
              </span>
            </div>

            <label className="ub-7c-check">
              <input
                type="checkbox"
                data-testid="toggle-world-visual-enabled"
                checked={worldProfile.enabled}
                onChange={(e) =>
                  setWorldProfile((prev) => ({ ...prev, enabled: e.target.checked }))
                }
              />
              <span>启用世界观视觉锚点（仅影响配图，不干扰纯酒馆模式）</span>
            </label>

            <details className="ub-7c-fold" data-testid="world-visual-advanced-fold">
              <summary className="ub-7c-fold-summary" data-testid="btn-toggle-world-advanced">
                <span>进阶生图词调校</span>
                <small>
                  {worldProfile.genreOverride
                    ? WORLD_VISUAL_GENRES[worldProfile.genreOverride].label
                    : '自动基调'}{' '}
                  · {promptLanguage === 'zh' ? '中文' : 'English'}
                </small>
              </summary>
              <div className="ub-7c-fold-body">
                <div className="ub-7c-row" style={{ alignItems: 'stretch' }}>
                  <label className="ub-7c-field" style={{ flex: 1, minWidth: 160 }}>
                    题材视觉基调
                    <select
                      className="ub-select"
                      data-testid="select-world-visual-genre"
                      value={worldProfile.genreOverride ?? ''}
                      disabled={!worldProfile.enabled}
                      onChange={(e) =>
                        setWorldProfile((prev) => ({
                          ...prev,
                          genreOverride: (e.target.value || null) as WorldVisualGenre | null,
                        }))
                      }
                    >
                      <option value="">
                        自动跟随本局（{WORLD_VISUAL_GENRES[inferredGenre].label}）
                      </option>
                      {(Object.keys(WORLD_VISUAL_GENRES) as WorldVisualGenre[]).map((g) => (
                        <option key={g} value={g}>
                          {WORLD_VISUAL_GENRES[g].label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="ub-7c-field" style={{ width: 140 }}>
                    提示词语言
                    <select
                      className="ub-select"
                      data-testid="select-prompt-language"
                      value={promptLanguage}
                      onChange={(e) => setPromptLanguage(e.target.value as ImagePromptLanguage)}
                    >
                      <option value="zh">中文提示词</option>
                      <option value="en">English</option>
                    </select>
                  </label>
                </div>

                <label className="ub-7c-field">
                  本局补充世界观视觉词（可选）
                  <textarea
                    className="ub-textarea"
                    rows={2}
                    data-testid="input-custom-world-tokens"
                    disabled={!worldProfile.enabled}
                    value={worldProfile.customWorldTokens}
                    placeholder="例如：青石雨巷、昏黄煤油街灯、潮湿民国大衣质地"
                    onChange={(e) =>
                      setWorldProfile((prev) => ({ ...prev, customWorldTokens: e.target.value }))
                    }
                  />
                </label>
              </div>
            </details>
          </section>

          <section className="ub-7c-card" data-testid="image-style-presets-card">
            <div className="ub-7c-row">
              <div>
                <span className="ub-7c-kicker">画风预设</span>
                <h3 className="ub-7c-heading">当前：{activePreset?.name ?? '跟随剧情'}</h3>
              </div>
              <button
                type="button"
                className="ub-btn ub-btn-pill"
                data-testid="btn-new-custom-style"
                onClick={() => {
                  tactile.tap();
                  setCreatingStyle((v) => !v);
                }}
              >
                {creatingStyle ? '收起新建' : '+ 新建画风'}
              </button>
            </div>

            {creatingStyle && (
              <div className="ub-7c-sheet-item" data-testid="custom-style-editor">
                <label className="ub-7c-field">
                  画风名称
                  <input
                    className="ub-input"
                    data-testid="input-custom-style-name"
                    value={newStyleName}
                    placeholder="如：港片胶片青橙 / 古典版画"
                    onChange={(e) => setNewStyleName(e.target.value)}
                  />
                </label>
                <label className="ub-7c-field">
                  一句话简介
                  <input
                    className="ub-input"
                    value={newStyleSubtitle}
                    placeholder="例如：雨夜霓虹与颗粒暗调"
                    onChange={(e) => setNewStyleSubtitle(e.target.value)}
                  />
                </label>
                <label className="ub-7c-field">
                  中文画风提示词
                  <textarea
                    className="ub-textarea"
                    rows={2}
                    data-testid="input-custom-style-zh"
                    value={newStyleZh}
                    placeholder="如：九十年代港片雨夜霓虹抽帧，青橙色阶与胶片颗粒"
                    onChange={(e) => setNewStyleZh(e.target.value)}
                  />
                </label>
                <label className="ub-7c-field">
                  英文画风提示词（可选，留空自动复用中文）
                  <textarea
                    className="ub-textarea"
                    rows={2}
                    value={newStyleEn}
                    placeholder="e.g. 1990s Hong Kong cinema rain-slick neon film still..."
                    onChange={(e) => setNewStyleEn(e.target.value)}
                  />
                </label>
                <div className="ub-7c-row">
                  <span className="ub-7c-muted">保存后可在本局及定向重拍中一键切换。</span>
                  <button
                    type="button"
                    className="ub-btn ub-btn-primary ub-btn-pill"
                    data-testid="btn-save-custom-style"
                    disabled={!newStyleName.trim() || (!newStyleZh.trim() && !newStyleEn.trim())}
                    onClick={() => void handleCreateCustomStyle()}
                  >
                    保存自定义画风
                  </button>
                </div>
              </div>
            )}

            <div className="ub-7c-style-grid">
              {visibleBuiltIns.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="ub-7c-style-tile"
                  data-testid={`style-preset-${preset.id}`}
                  aria-pressed={selectedStyleId === preset.id}
                  onClick={() => {
                    tactile.select();
                    setSelectedStyleId(preset.id);
                    setNotice('');
                  }}
                >
                  <div className="ub-7c-style-tile-top">
                    <span
                      className="ub-7c-swatch"
                      style={{
                        background: `linear-gradient(135deg, ${preset.swatch[0]}, ${preset.swatch[1]})`,
                      }}
                      aria-hidden="true"
                    />
                    {selectedStyleId === preset.id && <span className="ub-7c-pill">已选</span>}
                  </div>
                  <strong>{preset.name}</strong>
                  <small>{preset.subtitle}</small>
                </button>
              ))}
            </div>

            {builtIns.length > 6 && (
              <button
                type="button"
                className="ub-7c-expand-styles-btn"
                data-testid="btn-toggle-all-styles"
                onClick={() => {
                  tactile.tap();
                  setShowAllStyles((v) => !v);
                }}
              >
                {showAllStyles ? '收起部分画风 ▴' : `展开全部 ${builtIns.length} 套画风 ▾`}
              </button>
            )}

            {customs.length > 0 && (
              <div className="ub-7c-stack">
                <span className="ub-7c-kicker">自定义画风（{customs.length}）</span>
                {customs.map((preset) => (
                  <div
                    key={preset.id}
                    className="ub-7c-roster-item"
                    data-testid={`custom-style-item-${preset.id}`}
                  >
                    <button
                      type="button"
                      className="ub-7c-roster-pick"
                      aria-pressed={selectedStyleId === preset.id}
                      onClick={() => {
                        tactile.select();
                        setSelectedStyleId(preset.id);
                      }}
                    >
                      <span
                        className="ub-7c-swatch"
                        style={{
                          background: `linear-gradient(135deg, ${preset.swatch[0]}, ${preset.swatch[1]})`,
                        }}
                        aria-hidden="true"
                      />
                      <div>
                        <strong>{preset.name}</strong>
                        <p className="ub-7c-muted">{preset.subtitle}</p>
                      </div>
                    </button>
                    {selectedStyleId === preset.id && <span className="ub-7c-pill">已选</span>}
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost"
                      data-testid={`btn-delete-custom-style-${preset.id}`}
                      onClick={() => void handleDeleteCustomStyle(preset.id)}
                    >
                      删除
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'characters' && (
        <>
          <section className="ub-7c-card">
            <div className="ub-7c-row">
              <div>
                <span className="ub-7c-kicker">分层辨识核防换脸</span>
                <h3 className="ub-7c-heading">五官稳定锁定 · 衣着与持械随剧情演化</h3>
              </div>
              <button
                type="button"
                className="ub-btn ub-btn-pill"
                data-testid="btn-add-visual-sheet"
                onClick={addManualVisualSheet}
              >
                + 新增角色锚点
              </button>
            </div>
            <p className="ub-7c-muted">
              当剧情出现换装、战损、乔装、茶楼饮茶或换持新武器时，系统只保留不变的「核心辨识核（五官/发色/瞳色/印记）」，自动让步常驻旧衣与旧武器。
            </p>

            {sheets.length === 0 ? (
              <p className="ub-7c-muted">当前暂无角色视觉锚点，可先在人物工作室建档或点击上方新增。</p>
            ) : (
              <div className="ub-7c-stack">
                {sheets.map((sheet) => {
                  const fp = computeVisualIdentityFingerprint(sheet, activePreset);
                  const isEditingSheet = Boolean(editingSheetIds[sheet.id]);
                  return (
                    <article
                      key={sheet.id}
                      className="ub-7c-sheet-item"
                      data-testid="visual-sheet-card"
                      data-sheet-name={sheet.name}
                    >
                      <div className="ub-7c-sheet-head">
                        <div className="ub-7c-sheet-name">
                          <span>{sheet.name}</span>
                          {sheet.isProtagonist && <span className="ub-7c-pill">主角</span>}
                          {sheet.locked && <span className="ub-7c-pill">已锁定</span>}
                        </div>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span className="ub-7c-fp" data-testid="visual-sheet-fingerprint">
                            指纹 #{fp.slice(0, 8)}
                          </span>
                          <button
                            type="button"
                            className="ub-btn ub-btn-pill"
                            style={{ minHeight: 30, padding: '3px 10px', fontSize: 12 }}
                            data-testid="btn-toggle-visual-sheet-edit"
                            aria-expanded={isEditingSheet}
                            onClick={() => {
                              tactile.tap();
                              setEditingSheetIds((prev) => ({
                                ...prev,
                                [sheet.id]: !prev[sheet.id],
                              }));
                            }}
                          >
                            {isEditingSheet ? '收起' : '编辑'}
                          </button>
                        </div>
                      </div>

                      {!isEditingSheet ? (
                        <div className="ub-7c-stack" style={{ gap: 4 }}>
                          <p className="ub-7c-muted">
                            <strong style={{ color: 'var(--ub-text-primary)', fontWeight: 600 }}>辨识核：</strong>
                            {sheet.appearanceTokens.trim() || '尚未填写五官/发色/印记'}
                          </p>
                          <p className="ub-7c-muted">
                            <strong style={{ color: 'var(--ub-text-primary)', fontWeight: 600 }}>常驻服饰：</strong>
                            {sheet.outfitTokens.trim() || '跟随剧情'}
                            {sheet.allowSceneOutfitOverride ? '（剧情换装自动让步）' : ''}
                          </p>
                          {sheet.weaponAndPropsTokens.trim() && (
                            <p className="ub-7c-muted">
                              <strong style={{ color: 'var(--ub-text-primary)', fontWeight: 600 }}>标志器物：</strong>
                              {sheet.weaponAndPropsTokens.trim()} · {WEAPON_CARRY_MODE_META[sheet.weaponCarryMode].label}
                            </p>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="ub-7c-row">
                            <label className="ub-7c-field" style={{ flex: 1, minWidth: 120 }}>
                              角色名
                              <input
                                className="ub-input"
                                value={sheet.name}
                                onChange={(e) => updateSheet(sheet.id, { name: e.target.value })}
                              />
                            </label>
                            <label className="ub-7c-check" style={{ marginTop: 18 }}>
                              <input
                                type="checkbox"
                                checked={sheet.locked}
                                onChange={(e) => updateSheet(sheet.id, { locked: e.target.checked })}
                              />
                              <span>启用锁定</span>
                            </label>
                          </div>

                          <label className="ub-7c-field">
                            核心辨识核（五官 / 发色 / 瞳色 / 标志印记 · 永不随换装丢失）
                            <textarea
                              className="ub-textarea"
                              rows={2}
                              data-testid={`sheet-appearance-${sheet.id}`}
                              value={sheet.appearanceTokens}
                              placeholder="例如：冷白肤色，高束墨发配银簪，淡琥珀色瞳仁，左眉尾细浅疤痕"
                              onChange={(e) =>
                                updateSheet(sheet.id, { appearanceTokens: e.target.value })
                              }
                            />
                          </label>

                          <label className="ub-7c-field">
                            当前常驻服饰
                            <input
                              className="ub-input"
                              data-testid={`sheet-outfit-${sheet.id}`}
                              value={sheet.outfitTokens}
                              placeholder="例如：素青交领长衫，腰系墨绿流苏"
                              onChange={(e) => updateSheet(sheet.id, { outfitTokens: e.target.value })}
                            />
                          </label>

                          <label className="ub-7c-check">
                            <input
                              type="checkbox"
                              data-testid={`sheet-outfit-override-${sheet.id}`}
                              checked={sheet.allowSceneOutfitOverride}
                              onChange={(e) =>
                                updateSheet(sheet.id, { allowSceneOutfitOverride: e.target.checked })
                              }
                            />
                            <span>剧情出现换装 / 战损 / 乔装时，自动让步常驻服饰</span>
                          </label>

                          <label className="ub-7c-field">
                            标志武器 / 随身配饰
                            <input
                              className="ub-input"
                              data-testid={`sheet-weapon-${sheet.id}`}
                              value={sheet.weaponAndPropsTokens}
                              placeholder="例如：三尺秋水长剑 / 颈间青玉平安扣"
                              onChange={(e) =>
                                updateSheet(sheet.id, { weaponAndPropsTokens: e.target.value })
                              }
                            />
                          </label>

                          <label className="ub-7c-field">
                            武器与器物出场模式
                            <select
                              className="ub-select"
                              data-testid={`sheet-weapon-mode-${sheet.id}`}
                              value={sheet.weaponCarryMode}
                              onChange={(e) =>
                                updateSheet(sheet.id, {
                                  weaponCarryMode: e.target.value as WeaponCarryMode,
                                })
                              }
                            >
                              {(Object.keys(WEAPON_CARRY_MODE_META) as WeaponCarryMode[]).map(
                                (modeKey) => (
                                  <option key={modeKey} value={modeKey}>
                                    {WEAPON_CARRY_MODE_META[modeKey].label}
                                  </option>
                                ),
                              )}
                            </select>
                            <small className="ub-7c-muted">
                              {WEAPON_CARRY_MODE_META[sheet.weaponCarryMode].hint}
                            </small>
                          </label>
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {sheets.length > 0 && (
            <section className="ub-7c-card" data-testid="visual-consistency-live-test">
              <span className="ub-7c-kicker">防换脸实时模拟预览（离线零费用）</span>
              <input
                className="ub-input"
                data-testid="input-visual-test-scene"
                value={testPrompt}
                placeholder={`试输入镜头描述，如：${sheets[0].name}换上夜行衣在茶楼安静饮茶`}
                onChange={(e) => setTestPrompt(e.target.value)}
              />
              {previewResult && (
                <>
                  <div className="ub-img-tag-anchors">
                    {previewResult.appliedNames.map((n) => (
                      <span key={n} className="ub-7c-pill">
                        锁定辨识核：{n}
                      </span>
                    ))}
                    {previewResult.sceneAdaptedNames.map((n) => (
                      <span key={n} className="ub-7c-pill is-warm">
                        装束/持械已随剧情让步：{n}
                      </span>
                    ))}
                  </div>
                  <p className="ub-7c-muted" data-testid="visual-test-output">
                    {previewResult.prompt}
                  </p>
                </>
              )}
            </section>
          )}
        </>
      )}

      <div className="ub-cin-actions">
        <span role="status" data-testid="visual-anchor-notice">
          {notice || '保存后立即用于本局导演分镜与正文配图'}
        </span>
        <button
          type="button"
          className="ub-btn ub-btn-primary ub-btn-pill"
          data-testid="btn-save-visual-anchors"
          disabled={saving}
          onClick={() => void saveAll()}
        >
          {saving ? '保存中…' : '保存视觉锚点'}
        </button>
      </div>
    </div>
  );
};
