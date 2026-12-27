/**
 * ScheduledTasksSheet (Stage 7E) — XiaobaiX / LittleWhiteBox 4-scope scheduled tasks panel.
 * Supports:
 *   - 4 scopes: 全局 (global) / 预设 (preset, auto-linked to global active preset) / 角色 (character) / 会话 (session)
 *   - Master switch, inline HTML card render switch, floor display range (5 / 10 / 20 / 全部)
 *   - Create, toggle, edit schedule (interval/timing/floorType), delete, JSON import/export
 *   - Manual "立即执行" trigger (supports both <<taskjs>> and prompt scaffold tasks)
 */

import React, { useMemo, useState } from 'react';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { TavernPreset } from '@core/tavern/preset.js';
import {
  DEFAULT_TASK_EXTRACT_REGEX,
  isTaskEffectivelyEnabled,
  isTaskJsCommand,
  parseScheduledTasksJson,
  serializeScheduledTaskJson,
  type ScheduledTaskFloorDisplayRange,
  type ScheduledTaskFloorType,
  type ScheduledTaskRunLog,
  type ScheduledTaskScope,
  type XiaobaiRuntimePrefs,
  type XiaobaiScheduledTask,
} from '@core/tavern/scheduledTasks.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { FolioSwitch, SlidingSegmented } from '@ui/components/primitives/index.js';
import { exportFile } from '@ui/components/exportFile.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import './tavern7e.css';

export interface ScheduledTasksSheetProps {
  presetTasks: XiaobaiScheduledTask[];
  customTasks: XiaobaiScheduledTask[];
  xiaobaiPrefs: XiaobaiRuntimePrefs;
  activeGlobalPreset?: TavernPreset | null;
  activeSession?: TheaterSession | null;
  activeCard?: TavernCharacterCard | null;
  runLogs?: ScheduledTaskRunLog[];
  onSaveTask: (task: XiaobaiScheduledTask) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onUpdatePrefs: (patch: Partial<XiaobaiRuntimePrefs>) => Promise<void>;
  onRunTask?: (task: XiaobaiScheduledTask) => Promise<void>;
}

const SCOPE_LABELS: Record<ScheduledTaskScope, string> = {
  global: '全局',
  preset: '预设',
  character: '角色',
  session: '会话',
};

const FLOOR_RANGE_OPTIONS: Array<{ value: string; label: string; parsed: ScheduledTaskFloorDisplayRange }> = [
  { value: 'all', label: '全部幕次', parsed: 'all' },
  { value: '5', label: '近 5 幕', parsed: 5 },
  { value: '10', label: '近 10 幕', parsed: 10 },
  { value: '20', label: '近 20 幕', parsed: 20 },
];

export const ScheduledTasksSheet: React.FC<ScheduledTasksSheetProps> = ({
  presetTasks,
  customTasks,
  xiaobaiPrefs,
  activeGlobalPreset,
  activeSession,
  activeCard,
  runLogs = [],
  onSaveTask,
  onDeleteTask,
  onUpdatePrefs,
  onRunTask,
}) => {
  const [scope, setScope] = useState<ScheduledTaskScope>('global');
  const [showCreator, setShowCreator] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCommands, setNewCommands] = useState('<<taskjs>>await insertOrAssignVariables({ xb_tick: "ok" }); return "ok";</taskjs>>');
  const [newInterval, setNewInterval] = useState('2');
  const [newTiming, setNewTiming] = useState('after_ai');
  const [newFloorType, setNewFloorType] = useState<ScheduledTaskFloorType>('assistant');
  const [notice, setNotice] = useState('');

  const scopedTasks = useMemo(() => {
    if (scope === 'preset') return presetTasks;
    if (scope === 'global') return customTasks.filter((t) => t.scope === 'global');
    if (scope === 'character') {
      return customTasks.filter(
        (t) => t.scope === 'character' && (!activeCard?.id || t.ownerId === activeCard.id),
      );
    }
    return customTasks.filter(
      (t) => t.scope === 'session' && (!activeSession?.id || t.ownerId === activeSession.id),
    );
  }, [activeCard?.id, activeSession?.id, customTasks, presetTasks, scope]);

  const toggleTask = async (task: XiaobaiScheduledTask, nextEnabled: boolean) => {
    tactile.toggle(nextEnabled);
    if (task.scope === 'preset' && task.ownerId) {
      await onUpdatePrefs({
        presetTaskOverrides: {
          ...xiaobaiPrefs.presetTaskOverrides,
          [`${task.ownerId}:${task.id}`]: nextEnabled,
        },
      });
      return;
    }
    await onSaveTask({ ...task, disabled: !nextEnabled });
  };

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) {
      setNotice('请填写任务名称。');
      return;
    }
    const ownerId =
      scope === 'character'
        ? activeCard?.id
        : scope === 'session'
          ? activeSession?.id
          : scope === 'preset'
            ? activeGlobalPreset?.id
            : undefined;
    const targetScope: ScheduledTaskScope = scope === 'preset' ? 'global' : scope;
    const task: XiaobaiScheduledTask = {
      id: `xb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      scope: targetScope,
      ownerId: targetScope === 'global' ? undefined : ownerId,
      commands: newCommands,
      interval: Math.max(0, Math.floor(Number(newInterval) || 1)),
      floorType: newFloorType,
      triggerTiming: newTiming,
      disabled: false,
      buttonActivated: false,
      autoEnabled: true,
      extractRegex: DEFAULT_TASK_EXTRACT_REGEX,
      scaffold: [],
      includeWorldInfo: false,
      userPrefEnabled: false,
      userPrefRole: 'user',
      userPrefBefore: '',
      userPrefAfter: '',
      userPrefText: '',
      cleanAnchors: [],
      cleanBlockTags: [],
      cleanStripComments: false,
      updatedAt: Date.now(),
    };
    await onSaveTask(task);
    setNewName('');
    setShowCreator(false);
    setNotice(`已创建「${task.name}」并默认启用。`);
    tactile.confirm();
  };

  const handleImport = async (file: File) => {
    try {
      const targetScope: ScheduledTaskScope = scope === 'preset' ? 'global' : scope;
      const ownerId =
        targetScope === 'character'
          ? activeCard?.id
          : targetScope === 'session'
            ? activeSession?.id
            : undefined;
      const imported = parseScheduledTasksJson(await file.text(), targetScope, ownerId);
      for (const t of imported) {
        await onSaveTask(t);
      }
      setNotice(`已导入 ${imported.length} 条定时任务。`);
      tactile.confirm();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '导入任务失败，请检查 JSON 格式。');
    }
  };

  return (
    <div className="wk-7e-panel" data-testid="xiaobai-tasks-panel">
      <section className="wk-7e-card">
        <div className="wk-7e-head">
          <div>
            <h4>定时任务总控</h4>
            <p className="wk-7e-meta">
              默认开启、免二次确认弹窗；独立任务纯全局生效，预设内嵌任务随当前全局预设自动联动。
            </p>
          </div>
          <span className="wk-7e-pill is-jade">
            {xiaobaiPrefs.masterEnabled ? '运行中' : '已暂停'}
          </span>
        </div>

        <FolioSwitch
          checked={xiaobaiPrefs.masterEnabled}
          testId="switch-xiaobai-master"
          label="启用定时任务调度"
          description="关闭后暂停全部自动周期任务，手动执行仍可用。"
          onChange={(masterEnabled) => void onUpdatePrefs({ masterEnabled })}
        />

        <FolioSwitch
          checked={xiaobaiPrefs.inlineHtmlRenderEnabled}
          testId="switch-xiaobai-inline-html"
          label="内联前端 HTML 卡片渲染"
          description="开启后默认渲染预设/角色卡/正则输出的交互式前端卡片与状态栏。"
          onChange={(inlineHtmlRenderEnabled) =>
            void onUpdatePrefs({ inlineHtmlRenderEnabled })
          }
        />

        <div className="wk-7e-row-between">
          <span className="wk-7e-meta">剧场楼层显示范围（长对话流畅度优化）</span>
          <select
            className="ub-select"
            aria-label="楼层显示范围"
            data-testid="select-xiaobai-floor-range"
            value={String(xiaobaiPrefs.floorDisplayRange)}
            onChange={(e) => {
              const found = FLOOR_RANGE_OPTIONS.find((o) => o.value === e.target.value);
              if (found) void onUpdatePrefs({ floorDisplayRange: found.parsed });
            }}
          >
            {FLOOR_RANGE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="wk-7e-card">
        <div className="wk-7e-row-between">
          <h4>定时任务清单</h4>
          <div className="wk-7e-row">
            <label className="ub-mini-btn wk-7e-file-btn">
              导入 JSON
              <input
                type="file"
                accept=".json,application/json"
                aria-label="导入定时任务 JSON"
                data-testid="input-import-scheduled-task"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImport(f);
                  e.target.value = '';
                }}
              />
            </label>
            <button
              type="button"
              className="ub-btn ub-btn-primary"
              data-testid="btn-toggle-new-task"
              onClick={() => setShowCreator((prev) => !prev)}
            >
              {showCreator ? '取消新建' : '新建任务'}
            </button>
          </div>
        </div>

        <SlidingSegmented<ScheduledTaskScope>
          label="任务作用域"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'global', label: `全局 (${customTasks.filter((t) => t.scope === 'global').length})`, testId: 'task-scope-global' },
            { value: 'preset', label: `预设 (${presetTasks.length})`, testId: 'task-scope-preset' },
            { value: 'character', label: `角色 (${customTasks.filter((t) => t.scope === 'character').length})`, testId: 'task-scope-character' },
            { value: 'session', label: `会话 (${customTasks.filter((t) => t.scope === 'session').length})`, testId: 'task-scope-session' },
          ]}
        />

        {scope === 'preset' && (
          <div className="wk-7e-banner-note">
            当前全局预设：<strong>{activeGlobalPreset?.name ?? '默认预设'}</strong>。切换到其他预设时，此处内嵌定时任务会自动随之联动切换。
          </div>
        )}

        {showCreator && (
          <div className="wk-7e-item" data-testid="new-task-form">
            <div className="wk-7e-form-grid">
              <label className="wk-7e-field">
                <span>任务名称</span>
                <input
                  className="ub-input"
                  data-testid="input-new-task-name"
                  placeholder="例如：每2幕状态结算"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </label>
              <label className="wk-7e-field">
                <span>触发间隔（条）</span>
                <input
                  className="ub-input"
                  type="number"
                  min={0}
                  value={newInterval}
                  onChange={(e) => setNewInterval(e.target.value)}
                />
              </label>
              <label className="wk-7e-field">
                <span>触发时机</span>
                <select
                  className="ub-select"
                  value={newTiming}
                  onChange={(e) => setNewTiming(e.target.value)}
                >
                  <option value="after_ai">角色回复后 (after_ai)</option>
                  <option value="after_user">玩家发言后 (after_user)</option>
                  <option value="any_message">任一消息后 (any_message)</option>
                  <option value="chat_changed">切换会话时 (chat_changed)</option>
                </select>
              </label>
              <label className="wk-7e-field">
                <span>计数楼层</span>
                <select
                  className="ub-select"
                  value={newFloorType}
                  onChange={(e) => setNewFloorType(e.target.value as ScheduledTaskFloorType)}
                >
                  <option value="assistant">仅 AI 楼层</option>
                  <option value="user">仅玩家楼层</option>
                  <option value="all">全部可见楼层</option>
                </select>
              </label>
            </div>
            <label className="wk-7e-field">
              <span>指令或 &lt;&lt;taskjs&gt;&gt; 脚本</span>
              <textarea
                className="ub-textarea"
                rows={4}
                data-testid="input-new-task-commands"
                value={newCommands}
                onChange={(e) => setNewCommands(e.target.value)}
              />
            </label>
            <div className="wk-7e-row">
              <button
                type="button"
                className="ub-btn ub-btn-primary"
                data-testid="btn-save-new-task"
                onClick={() => void handleCreate()}
              >
                保存并启用
              </button>
            </div>
          </div>
        )}

        {notice && (
          <p className="wk-7e-meta" role="status" data-testid="xiaobai-task-notice">
            {notice}
          </p>
        )}

        {scopedTasks.length === 0 ? (
          <p className="wk-7e-meta">
            {scope === 'preset'
              ? '当前全局预设未内嵌定时任务。导入含定时任务的预设后将自动出现在这里。'
              : `暂无「${SCOPE_LABELS[scope]}」作用域任务，可点右上角「新建任务」或导入 JSON。`}
          </p>
        ) : (
          <div className="wk-7e-task-list">
            {scopedTasks.map((task) => {
              const enabled = isTaskEffectivelyEnabled(task, xiaobaiPrefs);
              const isJs = isTaskJsCommand(task.commands);
              return (
                <article
                  key={`${task.scope}:${task.id}`}
                  className={`wk-7e-item ${enabled ? '' : 'is-disabled'}`}
                  data-testid="xiaobai-task-item"
                >
                  <div className="wk-7e-item-head">
                    <div className="wk-7e-chips">
                      <strong>{task.name}</strong>
                      <span className={`wk-7e-pill ${task.scope === 'preset' ? 'is-gilt' : 'is-azure'}`}>
                        {task.scope === 'preset' ? '随全局预设联动' : SCOPE_LABELS[task.scope]}
                      </span>
                      <span className="wk-7e-pill">
                        {isJs ? 'taskjs 脚本' : 'STscript / 模板'}
                      </span>
                    </div>
                    <FolioSwitch
                      checked={enabled}
                      label={enabled ? '已启用' : '已停用'}
                      testId={`switch-task-${task.id}`}
                      onChange={(next) => void toggleTask(task, next)}
                    />
                  </div>
                  <p className="wk-7e-meta">
                    时机：{task.triggerTiming} · 每 {task.interval || 1} 条（{task.floorType}）
                    {task.scaffold.length > 0 ? ` · ${task.scaffold.length} 段模板` : ''}
                  </p>
                  <div className="wk-7e-row">
                    {onRunTask && (
                      <button
                        type="button"
                        className="ub-btn ub-btn-primary"
                        data-testid={`btn-run-task-${task.id}`}
                        onClick={() => {
                          tactile.tap();
                          void onRunTask(task).then(() =>
                            setNotice(`已触发执行「${task.name}」。`),
                          );
                        }}
                      >
                        立即执行
                      </button>
                    )}
                    <button
                      type="button"
                      className="ub-mini-btn"
                      onClick={() =>
                        void exportFile(
                          new Blob([serializeScheduledTaskJson(task)], {
                            type: 'application/json',
                          }),
                          `${task.name}.json`,
                        )
                      }
                    >
                      导出
                    </button>
                    {task.scope !== 'preset' && (
                      <button
                        type="button"
                        className="ub-mini-btn"
                        data-testid={`btn-delete-task-${task.id}`}
                        onClick={() => void onDeleteTask(task.id)}
                      >
                        删除
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {runLogs.length > 0 && (
        <section className="wk-7e-card">
          <h4>近期任务执行记录</h4>
          <div className="wk-7e-log-list">
            {runLogs.slice(0, 8).map((log) => (
              <div
                key={log.id}
                className={`wk-7e-log-row ${log.status === 'error' ? 'is-error' : ''}`}
              >
                <span className="wk-7e-log-msg">
                  <strong>{log.taskName}</strong> · {log.summary}
                </span>
                <span className="wk-7e-log-time">
                  {new Date(log.createdAt).toLocaleTimeString('zh-CN', { hour12: false })}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
