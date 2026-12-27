/**
 * Universal Literary Progression, Abilities, Conditions & 3-Compartment Inventory Panel.
 *
 * Read-First UX:
 * - Default Read Mode presents a calm, high-legibility literary dossier (zero inputs/selects/delete clutter).
 * - Explicit `编辑` / `完成编辑` toggle reveals mode switcher, realm revision, inline add forms & row controls.
 * - Uses `hydrateSessionProgression(session)` so xianxia/mystery/wuxia/fantasy/scifi & realm-bearing
 *   legacy saves automatically display their genre skin & starting realm instead of defaulting to `'off'`.
 *
 * Zero `color-mix()`, zero `100dvh`, zero `accent-color:` (WebView 91 & iOS 16.6 safe).
 */

import React, { useMemo, useState } from 'react';
import {
  ABILITY_PROFICIENCY_LABELS,
  ABILITY_PROFICIENCY_ORDER,
  describeLiteraryProgressStage,
  getProgressionSkin,
  hydrateSessionProgression,
  INVENTORY_COMPARTMENT_LABELS,
  type AbilityProficiency,
  type CharacterAbilityEntry,
  type CharacterConditionEntry,
  type InventoryCompartment,
  type InventoryItemEntry,
  type ProgressionMode,
  type ProgressionState,
} from '@core/theater/progressionEngine.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export interface ProgressionPanelProps {
  session: TheaterSession;
  hasModel?: boolean;
  onSaveSession: (next: TheaterSession) => Promise<void>;
  onRunSettlement?: () => Promise<{ ok: boolean; message: string }>;
  onOpenSeclusion?: () => void;
}

const COMPARTMENTS: readonly InventoryCompartment[] = ['equipped', 'stackable', 'stash'];

const MODE_META: Array<{ id: ProgressionMode; shortLabel: string; label: string; hint: string }> = [
  { id: 'full', shortLabel: '完整驱动', label: '完整驱动', hint: '自动结算并按文学描述同步给主 AI' },
  { id: 'recordOnly', shortLabel: '仅记录', label: '仅记录', hint: '只整理界面档案，不额外注入主 AI（适合重度定制预设）' },
  { id: 'off', shortLabel: '已关闭', label: '关闭', hint: '暂不追踪本局境界与物品变动' },
];

export const ProgressionPanel: React.FC<ProgressionPanelProps> = ({
  session,
  hasModel = false,
  onSaveSession,
  onRunSettlement,
  onOpenSeclusion,
}) => {
  const prog: ProgressionState = useMemo(() => hydrateSessionProgression(session), [session]);
  const skin = getProgressionSkin(prog.genreSkin);
  const stageText = describeLiteraryProgressStage(prog.stageProgress, skin);
  const modeInfo = MODE_META.find((m) => m.id === prog.mode) ?? MODE_META[0];

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settling, setSettling] = useState(false);
  const [notice, setNotice] = useState('');
  const [activeBag, setActiveBag] = useState<InventoryCompartment>('equipped');
  const [bagSearch, setBagSearch] = useState('');
  const [showBagSearch, setShowBagSearch] = useState(false);

  // Realm revision drafts (synced whenever entering edit mode)
  const [realmDraft, setRealmDraft] = useState(prog.currentRealm);
  const [progressDraft, setProgressDraft] = useState(prog.stageProgress);
  const [bottleneckDraft, setBottleneckDraft] = useState(prog.bottleneck);

  // Quick add drafts (Edit Mode only)
  const [abName, setAbName] = useState('');
  const [abEffect, setAbEffect] = useState('');
  const [abProf, setAbProf] = useState<AbilityProficiency>('novice');
  const [condName, setCondName] = useState('');
  const [condEffect, setCondEffect] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemQty, setItemQty] = useState('1');
  const [itemDesc, setItemDesc] = useState('');

  const filteredItems = useMemo(() => {
    const q = bagSearch.trim().toLowerCase();
    return prog.inventory.filter((item) => {
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          (item.effect ?? '').toLowerCase().includes(q)
        );
      }
      return item.compartment === activeBag;
    });
  }, [prog.inventory, activeBag, bagSearch]);

  async function commitProg(nextProg: ProgressionState, msg: string) {
    if (saving) return;
    setSaving(true);
    setNotice('');
    try {
      await onSaveSession({ ...session, progression: nextProg });
      setNotice(msg);
    } catch {
      setNotice('保存成长档案失败，请检查本机存储空间。');
    } finally {
      setSaving(false);
    }
  }

  function handleToggleEditing() {
    tactile.tap();
    if (!editing) {
      setRealmDraft(prog.currentRealm);
      setProgressDraft(prog.stageProgress);
      setBottleneckDraft(prog.bottleneck);
    }
    setEditing((prev) => !prev);
  }

  async function handleModeChange(mode: ProgressionMode) {
    tactile.select();
    await commitProg({ ...prog, mode }, `已切换为「${MODE_META.find((m) => m.id === mode)?.label}」。`);
  }

  async function handleSyncSettlement() {
    if (!onRunSettlement || settling) return;
    tactile.tap();
    setSettling(true);
    setNotice('正在按最新正文结算成长与行囊…');
    try {
      const res = await onRunSettlement();
      setNotice(res.message);
    } catch {
      setNotice('成长结算未能完成，正文未受影响。');
    } finally {
      setSettling(false);
    }
  }

  async function handleSaveRealmEdit() {
    tactile.confirm();
    await commitProg(
      {
        ...prog,
        currentRealm: realmDraft.trim(),
        stageProgress: Math.max(0, Math.min(100, Math.round(progressDraft))),
        bottleneck: bottleneckDraft.trim(),
      },
      '已更新当前境界与火候。',
    );
  }

  async function handleAddAbility() {
    const clean = abName.trim();
    if (!clean) return;
    tactile.tap();
    const entry: CharacterAbilityEntry = {
      id: `ab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      category: '技艺',
      proficiency: abProf,
      effect: abEffect.trim(),
      locked: false,
    };
    setAbName('');
    setAbEffect('');
    await commitProg({ ...prog, abilities: [...prog.abilities, entry] }, `已登记「${clean}」。`);
  }

  async function handleCycleAbilityProf(ab: CharacterAbilityEntry) {
    tactile.select();
    const idx = ABILITY_PROFICIENCY_ORDER.indexOf(ab.proficiency);
    const nextProf = ABILITY_PROFICIENCY_ORDER[(idx + 1) % ABILITY_PROFICIENCY_ORDER.length];
    const next = prog.abilities.map((x) => (x.id === ab.id ? { ...x, proficiency: nextProf } : x));
    await commitProg({ ...prog, abilities: next }, `「${ab.name}」火候调整为${ABILITY_PROFICIENCY_LABELS[nextProf]}。`);
  }

  async function handleToggleAbilityLock(id: string) {
    tactile.tap();
    const next = prog.abilities.map((x) => (x.id === id ? { ...x, locked: !x.locked } : x));
    await commitProg({ ...prog, abilities: next }, '已更新能力锁定状态。');
  }

  async function handleDeleteAbility(id: string) {
    tactile.tap();
    await commitProg({ ...prog, abilities: prog.abilities.filter((x) => x.id !== id) }, '已移除该项能力。');
  }

  async function handleAddCondition() {
    const clean = condName.trim();
    if (!clean) return;
    tactile.tap();
    const entry: CharacterConditionEntry = {
      id: `cond_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      severity: 'minor',
      effect: condEffect.trim(),
      locked: false,
    };
    setCondName('');
    setCondEffect('');
    await commitProg({ ...prog, conditions: [...prog.conditions, entry] }, `已记录状态「${clean}」。`);
  }

  async function handleDeleteCondition(id: string) {
    tactile.tap();
    await commitProg(
      { ...prog, conditions: prog.conditions.filter((x) => x.id !== id) },
      '已解除该状态。',
    );
  }

  async function handleAddItem() {
    const clean = itemName.trim();
    if (!clean) return;
    tactile.tap();
    const qty = Math.max(1, Number.parseInt(itemQty, 10) || 1);
    const entry: InventoryItemEntry = {
      id: `item_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      compartment: activeBag,
      quantity: qty,
      description: itemDesc.trim(),
      locked: false,
    };
    setItemName('');
    setItemQty('1');
    setItemDesc('');
    await commitProg({ ...prog, inventory: [...prog.inventory, entry] }, `已存入「${clean}」。`);
  }

  async function handleStepQty(item: InventoryItemEntry, delta: number) {
    tactile.tap();
    const nextQty = item.quantity + delta;
    const nextInv =
      nextQty <= 0 && !item.locked
        ? prog.inventory.filter((x) => x.id !== item.id)
        : prog.inventory.map((x) => (x.id === item.id ? { ...x, quantity: Math.max(0, nextQty) } : x));
    await commitProg({ ...prog, inventory: nextInv }, nextQty <= 0 && !item.locked ? `已耗尽移除「${item.name}」。` : '');
  }

  async function handleToggleItemLock(id: string) {
    tactile.tap();
    const nextInv = prog.inventory.map((x) => (x.id === id ? { ...x, locked: !x.locked } : x));
    await commitProg({ ...prog, inventory: nextInv }, '已更新物品锁定状态。');
  }

  async function handleMoveItemCompartment(item: InventoryItemEntry, target: InventoryCompartment) {
    tactile.select();
    const nextInv = prog.inventory.map((x) => (x.id === item.id ? { ...x, compartment: target } : x));
    await commitProg({ ...prog, inventory: nextInv }, `已将「${item.name}」移至${INVENTORY_COMPARTMENT_LABELS[target]}。`);
  }

  async function handleDeleteItem(id: string) {
    tactile.tap();
    await commitProg({ ...prog, inventory: prog.inventory.filter((x) => x.id !== id) }, '已移除该物品。');
  }

  const readyToBreak = prog.stageProgress >= 85;
  const searchVisible = prog.inventory.length >= 6 || showBagSearch || Boolean(bagSearch.trim());

  return (
    <div className="pg-root" data-testid="progression-panel" data-editing={editing ? 'true' : 'false'}>
      {/* Compact Read-First Top Bar */}
      <div className="pg-toolbar">
        <div className="pg-toolbar-left">
          <span className={`pg-status-pill is-${prog.mode}`}>{modeInfo.shortLabel}</span>
          <span className="pg-toolbar-title">{skin.sectionTitle}</span>
        </div>
        <div className="pg-toolbar-actions">
          {prog.mode !== 'off' && !session.pureTavernMode && onRunSettlement && (
            <button
              type="button"
              className="ub-btn ub-btn-pill pg-toolbar-btn"
              data-testid="btn-run-progression-settlement"
              disabled={settling || saving || !hasModel || session.messages.length === 0}
              onClick={() => void handleSyncSettlement()}
            >
              {settling ? '结算中…' : '同步'}
            </button>
          )}
          {prog.mode !== 'off' && !session.pureTavernMode && onOpenSeclusion && (
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-btn-pill pg-toolbar-btn"
              data-testid="btn-open-seclusion-from-card"
              onClick={() => {
                tactile.tap();
                onOpenSeclusion();
              }}
            >
              {readyToBreak ? skin.breakthroughButton : skin.seclusionTitle}
            </button>
          )}
          <button
            type="button"
            className={`ub-btn ub-btn-pill pg-toolbar-btn ${editing ? 'is-editing-active' : ''}`}
            data-testid="btn-toggle-progression-edit"
            aria-pressed={editing}
            onClick={handleToggleEditing}
          >
            {editing ? '完成编辑' : '编辑'}
          </button>
        </div>
      </div>

      {/* Mode Switcher — revealed ONLY inside Edit Mode */}
      {editing && (
        <div className="pg-mode-card" data-testid="progression-mode-card">
          <div className="pg-mode-row" role="group" aria-label="成长系统运行模式">
            {MODE_META.map((m) => (
              <button
                key={m.id}
                type="button"
                className="pg-mode-chip"
                data-testid={`progression-mode-${m.id}`}
                aria-pressed={prog.mode === m.id}
                disabled={saving}
                onClick={() => void handleModeChange(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="pg-mode-hint">{modeInfo.hint}</p>
        </div>
      )}

      {notice && (
        <p className="cb-banner is-success" role="status" data-testid="progression-notice">
          {notice}
        </p>
      )}

      {prog.mode === 'off' ? (
        <section className="pg-realm-card pg-off-card" data-testid="progression-off-card">
          <span className="pg-kicker">{skin.sectionTitle} · {skin.bagLabel}</span>
          <strong className="pg-realm-name">本局尚未开启成长追踪</strong>
          <p className="pg-mode-hint">
            开启后将随剧情自动记录{skin.realmLabel}、{skin.abilityLabel}、{skin.conditionLabel}与三分仓{skin.bagLabel}。
          </p>
          <div>
            <button
              type="button"
              className="ub-btn ub-btn-primary ub-btn-pill"
              data-testid="btn-enable-progression"
              disabled={saving}
              onClick={() => void handleModeChange('full')}
            >
              开启{skin.sectionTitle}与{skin.bagLabel}
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Realm Seal & Literary Progress Bar */}
          <section className="pg-realm-card" data-testid="progression-realm-card">
            <div className="pg-realm-head">
              <div>
                <span className="pg-kicker">{skin.sectionTitle} · {skin.realmLabel}</span>
                <strong className="pg-realm-name" data-testid="progression-realm-name">
                  {prog.currentRealm || '尚未定阶'}
                </strong>
              </div>
              <span className={`pg-stage-pill ${readyToBreak ? 'is-ready' : ''}`}>
                {stageText} · {prog.stageProgress}%
              </span>
            </div>

            <div
              className="pg-progress-track"
              role="progressbar"
              aria-valuenow={prog.stageProgress}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`pg-progress-fill ${readyToBreak ? 'is-ready' : ''}`}
                style={{ width: `${Math.max(2, prog.stageProgress)}%` }}
              />
            </div>

            {prog.bottleneck && (
              <p className="pg-bottleneck">
                <small>{skin.bottleneckLabel}：</small>
                {prog.bottleneck}
              </p>
            )}

            {prog.realmPerks.length > 0 && (
              <div className="pg-chip-list">
                {prog.realmPerks.map((perk, idx) => (
                  <span key={`${perk}_${idx}`} className="pg-perk-chip">
                    {perk}
                  </span>
                ))}
              </div>
            )}

            {editing && (
              <div className="pg-edit-grid" data-testid="progression-realm-editor">
                <input
                  className="ub-input"
                  data-testid="input-progression-realm"
                  value={realmDraft}
                  placeholder={`输入${skin.realmLabel}`}
                  onChange={(e) => setRealmDraft(e.target.value)}
                />
                <label className="pg-range-row">
                  <span>{skin.progressLabel} {progressDraft}%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={progressDraft}
                    onChange={(e) => setProgressDraft(Number(e.target.value))}
                  />
                </label>
                <input
                  className="ub-input"
                  value={bottleneckDraft}
                  placeholder={`${skin.bottleneckLabel}（可选）`}
                  onChange={(e) => setBottleneckDraft(e.target.value)}
                />
                <button
                  type="button"
                  className="ub-btn ub-btn-primary ub-btn-pill"
                  data-testid="btn-save-progression-realm"
                  disabled={saving}
                  onClick={() => void handleSaveRealmEdit()}
                >
                  保存境界
                </button>
              </div>
            )}
          </section>

          {/* Abilities */}
          <section className="pg-card">
            <div className="pg-card-head">
              <strong>{skin.abilityLabel}</strong>
              <small>{prog.abilities.length} 项</small>
            </div>
            {prog.abilities.length === 0 ? (
              <p className="cb-muted">正文习得功法或手段后会自动归档。</p>
            ) : (
              <div className="pg-list">
                {prog.abilities.map((ab) => (
                  <article key={ab.id} className="pg-row-item">
                    <div className="pg-row-top">
                      <span className="pg-row-title">{ab.name}</span>
                      <div className="pg-row-badges">
                        {editing ? (
                          <>
                            <button
                              type="button"
                              className="pg-prof-btn"
                              title="点击切换火候"
                              onClick={() => void handleCycleAbilityProf(ab)}
                            >
                              {ABILITY_PROFICIENCY_LABELS[ab.proficiency]}
                            </button>
                            <button
                              type="button"
                              className="pg-mini-link"
                              onClick={() => void handleToggleAbilityLock(ab.id)}
                            >
                              {ab.locked ? '已锁' : '锁'}
                            </button>
                            <button
                              type="button"
                              className="pg-mini-link is-danger"
                              onClick={() => void handleDeleteAbility(ab.id)}
                            >
                              删
                            </button>
                          </>
                        ) : (
                          <>
                            <span className="pg-prof-pill">
                              {ABILITY_PROFICIENCY_LABELS[ab.proficiency]}
                            </span>
                            {ab.locked && <span className="pg-lock-badge">已锁</span>}
                          </>
                        )}
                      </div>
                    </div>
                    {ab.effect && <p className="pg-row-sub">{ab.effect}</p>}
                    {ab.costOrLimit && <p className="pg-row-limit">代价/限制：{ab.costOrLimit}</p>}
                  </article>
                ))}
              </div>
            )}
            {editing && (
              <div className="pg-inline-add" data-testid="progression-ability-add-form">
                <input
                  className="ub-input"
                  placeholder="功法/技能名"
                  value={abName}
                  onChange={(e) => setAbName(e.target.value)}
                />
                <select
                  className="ub-select"
                  value={abProf}
                  onChange={(e) => setAbProf(e.target.value as AbilityProficiency)}
                >
                  {ABILITY_PROFICIENCY_ORDER.map((p) => (
                    <option key={p} value={p}>
                      {ABILITY_PROFICIENCY_LABELS[p]}
                    </option>
                  ))}
                </select>
                <input
                  className="ub-input"
                  placeholder="效果简述（可选）"
                  value={abEffect}
                  onChange={(e) => setAbEffect(e.target.value)}
                />
                <button
                  type="button"
                  className="ub-btn ub-btn-pill"
                  disabled={saving || !abName.trim()}
                  onClick={() => void handleAddAbility()}
                >
                  + 添加
                </button>
              </div>
            )}
          </section>

          {/* Conditions — collapses to 1 crisp line when empty in Read Mode */}
          {!editing && prog.conditions.length === 0 ? (
            <div className="pg-status-line" data-testid="progression-conditions-empty-line">
              <strong>{skin.conditionLabel}</strong>
              <span>当前安稳，无伤势、丹毒或侵蚀隐患</span>
            </div>
          ) : (
            <section className="pg-card">
              <div className="pg-card-head">
                <strong>{skin.conditionLabel}</strong>
                <small>{prog.conditions.length} 项</small>
              </div>
              {prog.conditions.length === 0 ? (
                <p className="cb-muted">当前无伤势、丹毒或侵蚀隐患。</p>
              ) : (
                <div className="pg-chip-list">
                  {prog.conditions.map((c) => (
                    <span key={c.id} className={`pg-cond-chip is-${c.severity}`}>
                      <span>{c.name}{c.effect ? ` · ${c.effect}` : ''}</span>
                      {editing && (
                        <button
                          type="button"
                          aria-label={`解除 ${c.name}`}
                          onClick={() => void handleDeleteCondition(c.id)}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
              {editing && (
                <div className="pg-inline-add is-two" data-testid="progression-condition-add-form">
                  <input
                    className="ub-input pg-add-full"
                    placeholder="新增状态、伤势或隐患"
                    value={condName}
                    onChange={(e) => setCondName(e.target.value)}
                  />
                  <input
                    className="ub-input"
                    placeholder="影响（可选）"
                    value={condEffect}
                    onChange={(e) => setCondEffect(e.target.value)}
                  />
                  <button
                    type="button"
                    className="ub-btn ub-btn-pill"
                    disabled={saving || !condName.trim()}
                    onClick={() => void handleAddCondition()}
                  >
                    + 记录
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 3-Compartment Inventory */}
          <section className="pg-card" data-testid="progression-inventory-card">
            <div className="pg-card-head">
              <strong>{skin.bagLabel}</strong>
              <div className="pg-card-head-right">
                {prog.inventory.length > 0 && prog.inventory.length < 6 && (
                  <button
                    type="button"
                    className="pg-mini-link"
                    onClick={() => {
                      tactile.tap();
                      setShowBagSearch((v) => !v);
                    }}
                  >
                    {searchVisible ? '收起搜索' : '搜索'}
                  </button>
                )}
                <small>共 {prog.inventory.length} 种</small>
              </div>
            </div>

            <div className="pg-bag-tabs" role="tablist" aria-label="物品分仓">
              {COMPARTMENTS.map((comp) => {
                const count = prog.inventory.filter((i) => i.compartment === comp).length;
                return (
                  <button
                    key={comp}
                    type="button"
                    role="tab"
                    className="pg-bag-tab"
                    data-testid={`bag-tab-${comp}`}
                    aria-selected={activeBag === comp && !bagSearch.trim()}
                    onClick={() => {
                      tactile.select();
                      setBagSearch('');
                      setActiveBag(comp);
                    }}
                  >
                    {INVENTORY_COMPARTMENT_LABELS[comp]} ({count})
                  </button>
                );
              })}
            </div>

            {searchVisible && (
              <input
                className="ub-input pg-bag-search"
                type="search"
                placeholder="跨仓搜索物品名或效用…"
                value={bagSearch}
                onChange={(e) => setBagSearch(e.target.value)}
              />
            )}

            {filteredItems.length === 0 ? (
              <p className="cb-muted">
                {bagSearch.trim()
                  ? '未找到匹配物品。'
                  : `${INVENTORY_COMPARTMENT_LABELS[activeBag]}暂空。`}
              </p>
            ) : (
              <div className="pg-list">
                {filteredItems.map((item) => (
                  <article key={item.id} className="pg-row-item" data-testid="inventory-item-row">
                    <div className="pg-row-top">
                      <span className="pg-row-title">
                        {item.name}
                        <span className="pg-qty-tag">×{item.quantity}{item.unit ?? ''}</span>
                      </span>
                      <div className="pg-row-badges">
                        {editing ? (
                          <>
                            <button
                              type="button"
                              className="pg-qty-btn"
                              aria-label={`减少 ${item.name}`}
                              onClick={() => void handleStepQty(item, -1)}
                            >
                              −
                            </button>
                            <button
                              type="button"
                              className="pg-qty-btn"
                              aria-label={`增加 ${item.name}`}
                              onClick={() => void handleStepQty(item, 1)}
                            >
                              +
                            </button>
                            <select
                              className="pg-comp-select"
                              aria-label={`移动 ${item.name} 分仓`}
                              value={item.compartment}
                              onChange={(e) =>
                                void handleMoveItemCompartment(item, e.target.value as InventoryCompartment)
                              }
                            >
                              {COMPARTMENTS.map((c) => (
                                <option key={c} value={c}>
                                  {INVENTORY_COMPARTMENT_LABELS[c]}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="pg-mini-link"
                              onClick={() => void handleToggleItemLock(item.id)}
                            >
                              {item.locked ? '已锁' : '锁'}
                            </button>
                            <button
                              type="button"
                              className="pg-mini-link is-danger"
                              onClick={() => void handleDeleteItem(item.id)}
                            >
                              删
                            </button>
                          </>
                        ) : (
                          item.locked && <span className="pg-lock-badge">已锁</span>
                        )}
                      </div>
                    </div>
                    {(item.effect || item.description) && (
                      <p className="pg-row-sub">{item.effect || item.description}</p>
                    )}
                  </article>
                ))}
              </div>
            )}

            {editing && (
              <div className="pg-inline-add" data-testid="progression-item-add-form">
                <input
                  className="ub-input"
                  placeholder={`存入${INVENTORY_COMPARTMENT_LABELS[activeBag]}…`}
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                />
                <input
                  className="ub-input pg-add-qty"
                  type="number"
                  min={1}
                  aria-label="物品数量"
                  value={itemQty}
                  onChange={(e) => setItemQty(e.target.value)}
                />
                <input
                  className="ub-input"
                  placeholder="说明/效用（可选）"
                  value={itemDesc}
                  onChange={(e) => setItemDesc(e.target.value)}
                />
                <button
                  type="button"
                  className="ub-btn ub-btn-pill"
                  disabled={saving || !itemName.trim()}
                  onClick={() => void handleAddItem()}
                >
                  + 存入
                </button>
              </div>
            )}
          </section>

          {prog.recentLogs.length > 0 && (
            <details className="pg-card pg-log-fold">
              <summary className="pg-log-summary">
                <span>近期结算依据（{prog.recentLogs.length}）</span>
                <small>仅作核对</small>
              </summary>
              <div className="pg-list" style={{ marginTop: 8 }}>
                {prog.recentLogs.slice(0, 8).map((log, idx) => (
                  <div key={`${log.turnIndex}_${idx}`} className="pg-log-row">
                    <strong>第 {log.turnIndex} 幕 · {log.summary}</strong>
                    {log.evidence && <small>依据：「{log.evidence}」</small>}
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
};
