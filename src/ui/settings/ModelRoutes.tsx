import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_FEATURE_ROUTING,
  DEFAULT_TRANSPORT_SETTINGS,
  FEATURE_MODEL_ROLE_META,
  normalizeTransportSettings,
  reasoningEffortLabel,
  resolveFeatureProfiles,
  type AssistanceSettings,
  type FeatureModelRole,
  type FeatureModelRouting,
  type ModelProfile,
  type RoutePurpose,
  type TransportSettings,
} from '@core/ai/modelProfiles.js';
import {
  BUILTIN_OPENAI_TTS_VOICES,
  DEFAULT_TTS_SETTINGS,
  resolveTtsProfile,
  synthesizeSpeechBytes,
  TTS_RESPONSE_FORMATS,
  TtsSettingsStore,
  type TtsResponseFormat,
  type TtsVoiceSettings,
} from '@core/ai/speechApi.js';
import { deriveEmbeddingUrl } from '@core/theater/dataBankAndRecap.js';
import { useSlidingIndicator } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { SettingsViewProps } from './SettingsView.js';
import { Ink, SettingsSheet } from './SettingsTools.js';
import { kinds, RouteEditor } from './RouteEditor.js';
import '@ui/theater/cinema7c.css';

const about: Record<RoutePurpose, string> = {
  chat: '第一条已启用的路线用于正文与手动辅助。按优先级从上到下排列。',
  image: '用于导演拍摄与定妆。剧场手选优先，否则使用第一条已启用的生图路线。',
  tts: 'OpenAI 兼容 /v1/audio/speech 自定义语音合成，支持 gpt-4o-mini-tts、Fish Audio、硅基流动或本地 CosyVoice。',
  embedding: '默认使用本机检索。保存 Embedding 路线后需单独授权，停用后恢复本机检索。',
};
const options = {
  fallback: ['文字路线自动切换', '未收到正文且遇到 HTTP 429 或 5xx 时，向下一条已启用的文字路线发送同一报文，可能额外计费。'],
  people: ['AI 自动人物建档与羁绊同步', '正文保存后由摘要模型在后台自动识别出场人物、补全档案与同步配角好感羁绊；纯酒馆模式自动关闭。'],
  chronicle: ['AI 自动场记复盘（连续性账本与时间线）', '正文保存后由摘要模型在后台自动维护场景锚点、已确立事实、语义吃书冲突与原著时间线偏离；绝不占用主 AI 输出预算，纯酒馆模式自动关闭。'],
  recap: ['AI 润色前情提要', '仅在前情提要中点击润色时请求文字模型，可能计费。'],
};

const FIRST_TOKEN_PRESETS: readonly { label: string; value: number | null }[] = [
  { label: '30s', value: 30 },
  { label: '60s', value: 60 },
  { label: '120s', value: 120 },
  { label: '不限', value: null },
];
const TOTAL_TIMEOUT_PRESETS: readonly { label: string; value: number | null }[] = [
  { label: '120s', value: 120 },
  { label: '300s', value: 300 },
  { label: '600s', value: 600 },
  { label: '不限', value: null },
];

export function ModelRoutes(props: SettingsViewProps) {
  const {profiles, profileStore, onProfilesChanged, runtime} = props;
  const ttsStore = useMemo(() => new TtsSettingsStore(runtime.storage), [runtime.storage]);
  const [kind, chooseKind] = useState<RoutePurpose>('chat');
  const [optionsState, setOptions] = useState<AssistanceSettings>();
  const [routingState, setRouting] = useState<FeatureModelRouting>(DEFAULT_FEATURE_ROUTING);
  const [transportState, setTransportState] = useState<TransportSettings>(DEFAULT_TRANSPORT_SETTINGS);
  const [firstTokenInput, setFirstTokenInput] = useState('60');
  const [totalTimeoutInput, setTotalTimeoutInput] = useState('');
  const [ttsSettings, setTtsSettings] = useState<TtsVoiceSettings>(DEFAULT_TTS_SETTINGS);
  const [newCastKey, setNewCastKey] = useState('');
  const [newCastVoice, setNewCastVoice] = useState('nova');
  const [ttsAuditioning, setTtsAuditioning] = useState(false);
  const [ttsStatus, setTtsStatus] = useState('');
  const auditionAudioRef = useRef<HTMLAudioElement | null>(null);
  const auditionUrlRef = useRef<string | null>(null);
  const [read, retry] = useState(0);
  const [unavailable, setUnavailable] = useState(false);
  const [editor, edit] = useState<{ previous?: ModelProfile; cloneFrom?: ModelProfile }>();
  const [review, ask] = useState<{target: ModelProfile; remove: boolean}>();
  const [busy, working] = useState(false);
  const [notice, report] = useState('');
  const guard = useRef(false);
  const segRef = useRef<HTMLDivElement>(null);
  const segPill = useSlidingIndicator(segRef, '[aria-pressed="true"]', kind);
  const routes = profiles.filter(p => (p.purpose ?? 'chat') === kind);
  const main = routes.find(p => p.enabled);
  const vector = kind === 'embedding';

  useEffect(() => {
    let reading = true;
    setUnavailable(false);
    void Promise.all([
      profileStore.getAssistance(),
      profileStore.getFeatureRouting().catch(() => ({ ...DEFAULT_FEATURE_ROUTING })),
      profileStore.getTransportSettings().catch(() => ({ ...DEFAULT_TRANSPORT_SETTINGS })),
      ttsStore.load().catch(() => ({ ...DEFAULT_TTS_SETTINGS, castVoiceMap: {} })),
    ]).then(
      ([result, routing, transport, tts]) => {
        if (reading) {
          setOptions(result);
          setRouting(routing);
          setTransportState(transport);
          setFirstTokenInput(
            transport.firstTokenTimeoutSec ? String(transport.firstTokenTimeoutSec) : '',
          );
          setTotalTimeoutInput(
            transport.totalTimeoutSec ? String(transport.totalTimeoutSec) : '',
          );
          setTtsSettings(tts);
        }
      },
      () => { if (reading) setUnavailable(true); },
    );
    return () => {
      reading = false;
      auditionAudioRef.current?.pause();
      if (auditionUrlRef.current) {
        URL.revokeObjectURL(auditionUrlRef.current);
        auditionUrlRef.current = null;
      }
    };
  }, [profileStore, ttsStore, read]);

  async function saveTts(next: TtsVoiceSettings, feedback = '') {
    setTtsSettings(next);
    try {
      const savedSettings = await ttsStore.save(next);
      setTtsSettings(savedSettings);
      if (feedback) setTtsStatus(feedback);
    } catch {
      setTtsStatus('语音设置未能写入本机存储。');
    }
  }

  async function runTtsAudition() {
    if (ttsAuditioning) {
      auditionAudioRef.current?.pause();
      setTtsAuditioning(false);
      setTtsStatus('已停止试听。');
      return;
    }
    const activeTts = resolveTtsProfile(profiles, ttsSettings.routeProfileId);
    if (!activeTts) {
      setTtsStatus('请先新增并启用一条 OpenAI 兼容语音（TTS）路线。');
      return;
    }
    setTtsAuditioning(true);
    setTtsStatus(`正在向「${activeTts.label}」合成试听语音…`);
    try {
      const apiKey = await profileStore.getProfileApiKey(activeTts.id, activeTts);
      const res = await synthesizeSpeechBytes({
        http: runtime.http,
        profile: activeTts,
        apiKey,
        input: '纸页轻翻，未完的故事此刻由你续写。',
        voice: ttsSettings.defaultVoice,
        speed: ttsSettings.speed,
        responseFormat: ttsSettings.responseFormat,
        instructions: ttsSettings.instructions,
      });
      const sizeKb = Math.max(1, Math.round(res.bytes.byteLength / 1024));
      const receiptText = `试听已合成（${sizeKb} KB · ${res.mimeType}）`;
      setTtsStatus(receiptText);
      if (auditionUrlRef.current) URL.revokeObjectURL(auditionUrlRef.current);
      const blob = new Blob([new Uint8Array(res.bytes)], { type: res.mimeType });
      const url = URL.createObjectURL(blob);
      auditionUrlRef.current = url;
      const audio = new Audio(url);
      auditionAudioRef.current = audio;
      audio.onended = () => setTtsAuditioning(false);
      audio.onerror = () => {
        setTtsAuditioning(false);
        setTtsStatus(`${receiptText}；当前播放环境未解码该音频格式，可改选 MP3 或 WAV。`);
      };
      await audio.play().catch(() => {
        setTtsAuditioning(false);
      });
    } catch (err) {
      setTtsAuditioning(false);
      setTtsStatus(err instanceof Error ? err.message : '语音试听失败，请核对路线与密钥。');
    }
  }

  async function run(write: () => Promise<void>, message = '') {
    if (guard.current) return;
    guard.current = true;
    working(true);
    report('');
    try {
      await write();
      await onProfilesChanged();
      report(message);
    } catch (err) {
      const detail = err instanceof Error ? err.message.trim() : '';
      report(
        detail && /[\u4e00-\u9fff]/.test(detail)
          ? detail
          : '设置未能完整保存或刷新。请核对明文地址，并检查本机存储与密钥库。未发送生成请求。',
      );
      await onProfilesChanged().catch(() => {});
    } finally {
      ask(undefined);
      working(false);
      guard.current = false;
    }
  }
  function move(index: number, delta: number) {
    const selected = routes[index];
    const other = routes[index + delta];
    if (!selected || !other) return;
    const ids = profiles.map(p => p === selected ? other.id : p === other ? selected.id : p.id);
    void run(() => profileStore.reorder(ids));
  }
  function toggle(profile: ModelProfile) {
    if (vector && !profile.enabled) ask({target: profile, remove: false});
    else void run(() => profileStore.setEnabled(profile.id, !profile.enabled),
      vector ? '已撤销授权，当前仅在本机检索。' : '');
  }
  function configure(option: keyof AssistanceSettings) {
    if (!optionsState) return;
    const next = { ...optionsState, [option]: !optionsState[option] };
    tactile.toggle(Boolean(next[option]));
    void run(async () => {
      await profileStore.saveAssistance(next);
      setOptions(next);
    });
  }
  async function saveTransport(patch: Partial<TransportSettings>, feedback = '') {
    const normalized = normalizeTransportSettings({ ...transportState, ...patch });
    setTransportState(normalized);
    setFirstTokenInput(
      normalized.firstTokenTimeoutSec ? String(normalized.firstTokenTimeoutSec) : '',
    );
    setTotalTimeoutInput(
      normalized.totalTimeoutSec ? String(normalized.totalTimeoutSec) : '',
    );
    try {
      const saved = await profileStore.saveTransportSettings(normalized);
      setTransportState(saved);
      if (feedback) report(feedback);
    } catch {
      report('流式与超时设置未能写入本机存储。');
    }
  }
  function updateFeatureRoute(role: FeatureModelRole, profileId: string) {
    const key = FEATURE_MODEL_ROLE_META[role].key;
    const next: FeatureModelRouting = {
      ...routingState,
      [key]: profileId || null,
    };
    tactile.select();
    void run(async () => {
      const savedRouting = await profileStore.saveFeatureRouting(next);
      setRouting(savedRouting);
    }, `已更新「${FEATURE_MODEL_ROLE_META[role].title}」绑定模型。`);
  }
  function updateDecisionRouting(profileId: string) {
    const nextId = profileId || null;
    const chosen = nextId ? enabledChatRoutes.find((p) => p.id === nextId) : undefined;
    const nextModel = chosen?.model || 'gemini-decision-2';
    const next: FeatureModelRouting = {
      ...routingState,
      decisionProfileId: nextId,
      decisionModel: nextModel,
    };
    tactile.select();
    void run(async () => {
      const savedRouting = await profileStore.saveFeatureRouting(next);
      setRouting(savedRouting);
      await props.onUpdateTavernCompat?.({
        defaultFateDecisionEnabled: Boolean(savedRouting.decisionProfileId),
        defaultFateDecisionProfileId: savedRouting.decisionProfileId ?? null,
        defaultFateDecisionModel: savedRouting.decisionModel ?? 'gemini-decision-2',
      });
    }, chosen ? `已绑定命运智能裁决模型「${chosen.label}」。` : '已切换命运智能裁决为本机零延迟判定。');
  }
  const enabledChatRoutes = profiles.filter((p) => p.enabled && (p.purpose ?? 'chat') === 'chat');
  const selectedDecisionProfileId = routingState.decisionProfileId ?? '';
  const activeDecisionProfile = selectedDecisionProfileId
    ? enabledChatRoutes.find((p) => p.id === selectedDecisionProfileId) ?? null
    : null;
  const assignedRolesByProfile = (profileId: string): string[] => {
    if (kind !== 'chat') return [];
    const labels: string[] = [];
    for (const role of ['chat', 'deconstruction', 'summary', 'suggestions'] as const) {
      const resolved = resolveFeatureProfiles(profiles, routingState, role, false)[0];
      if (resolved?.id === profileId) {
        labels.push(
          role === 'chat'
            ? '正文'
            : role === 'deconstruction'
              ? '拆书'
              : role === 'summary'
                ? '摘要'
                : '建议',
        );
      }
    }
    if (activeDecisionProfile?.id === profileId) {
      labels.push('裁决');
    }
    return labels;
  };

  return <>
    <div
      ref={segRef}
      role="group"
      aria-label="路线用途"
      className="pref-segments"
      data-sliding-ready={segPill.ready ? 'true' : 'false'}
    >
      {segPill.ready && (
        <span
          aria-hidden="true"
          className="ub-seg-pill pref-segments-pill"
          style={{
            width: `${segPill.width}px`,
            height: `${segPill.height}px`,
            transform: `translate3d(${segPill.x}px, ${segPill.y}px, 0)`,
          }}
        />
      )}
      {(Object.keys(kinds) as RoutePurpose[]).map(purpose =>
        <button key={purpose} data-testid={'route-kind-' + purpose} aria-pressed={kind === purpose}
          disabled={busy} onClick={() => { tactile.select(); chooseKind(purpose); report(''); }}>
          {kinds[purpose]}
        </button>,
      )}
    </div>
    <div className="pref-stack pref-routes-wrap">
      <div className="pref-section-bar">
        <div className="pref-section-heading">
          <h3>{main ? '当前' + (vector ? '已授权' : '首选') : vector ? '仅本机检索' : '未启用' + kinds[kind] + '路线'}</h3>
          <p className="ub-muted">{about[kind]}</p>
        </div>
        <button className="ub-btn ub-btn-primary ub-btn-pill" data-testid="route-add" disabled={busy}
          onClick={() => {edit({}); report('');}}><Ink name="add" size={16}/>新增路线</button>
      </div>
      {notice && <p role="status" className="pref-note" data-testid="route-notice">{notice}</p>}
      {kind === 'chat' && enabledChatRoutes.length > 0 && (
        <section className="pref-card pref-stack" data-testid="feature-model-routing-card">
          <div className="pref-card-head">
            <div>
              <h3>功能模型分类分配</h3>
              <p className="ub-muted">
                正文可配主力大模型，拆书 / 摘要 / 建议可单独指派高速经济模型，各自独立生效思考强度。
              </p>
            </div>
            <span className="pref-kicker-pill">按用途分流</span>
          </div>
          <div className="pref-role-grid">
            {(['chat', 'deconstruction', 'summary', 'suggestions'] as const).map((role) => {
              const meta = FEATURE_MODEL_ROLE_META[role];
              const selectedId = routingState[meta.key] ?? '';
              const effective = resolveFeatureProfiles(profiles, routingState, role, false)[0];
              const shortEffort = reasoningEffortLabel(effective?.reasoningEffort).replace('Thinking: ', '');
              return (
                <label key={role} className="pref-role-tile">
                  <span className="pref-role-tile-top">
                    <strong>{meta.title}</strong>
                    <span className="pref-role-chip">
                      {effective ? `${effective.label} · ${shortEffort}` : '未启用'}
                    </span>
                  </span>
                  <select
                    className="ub-select"
                    data-testid={`feature-route-${role}`}
                    value={selectedId}
                    disabled={busy}
                    onChange={(e) => updateFeatureRoute(role, e.target.value)}
                  >
                    <option value="">
                      {role === 'chat'
                        ? `默认（首选文字路线：${main?.label ?? '无'}）`
                        : `跟随正文主对话（${resolveFeatureProfiles(profiles, routingState, 'chat', false)[0]?.label ?? '无'}）`}
                    </option>
                    {enabledChatRoutes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                        {p.label !== p.model ? ` (${p.model})` : ''} · {reasoningEffortLabel(p.reasoningEffort)}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
            <div className="pref-role-tile" data-testid="feature-route-decision-tile">
              <span className="pref-role-tile-top">
                <strong>命运智能裁决</strong>
                <span className="pref-role-chip">
                  {activeDecisionProfile
                    ? `${activeDecisionProfile.label} · ${activeDecisionProfile.provider === 'gemini' ? 'Decisions' : 'JSON'}`
                    : '本机判定'}
                </span>
              </span>
              <select
                className="ub-select"
                data-testid="feature-route-decision"
                value={activeDecisionProfile ? activeDecisionProfile.id : ''}
                disabled={busy}
                onChange={(e) => updateDecisionRouting(e.target.value)}
              >
                <option value="">本机情境判定（默认 · 零消耗）</option>
                {enabledChatRoutes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                    {p.label !== p.model ? ` (${p.model})` : ''} ·{' '}
                    {p.provider === 'gemini' ? 'Gemini Decisions' : 'OpenAI 兼容'}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>
      )}
      {kind === 'tts' && (
        <section className="pref-card pref-stack" data-testid="tts-settings-card">
          <div className="pref-split">
            <h3>语音合成（TTS）音色与角色声线</h3>
            <button
              type="button"
              className="ub-btn ub-btn-pill"
              data-testid="btn-tts-audition"
              disabled={busy || !resolveTtsProfile(profiles, ttsSettings.routeProfileId)}
              onClick={() => void runTtsAudition()}
            >
              {ttsAuditioning ? '停止试听' : '试听当前音色'}
            </button>
          </div>
          <p className="ub-muted">
            剧场单幕点击播报按钮时直连此处配置的语音 API（密钥存原生安全库）；支持按角色名单独绑定声线。
          </p>
          <label className="pref-stack" style={{ gap: 5 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>默认音色 ID（可点选或自由填写自定义声线名）</span>
            <input
              className="ub-input"
              data-testid="input-tts-default-voice"
              value={ttsSettings.defaultVoice}
              placeholder="例如 alloy / nova / FunAudioLLM/CosyVoice2-0.5B:alex"
              onChange={(e) => setTtsSettings((prev) => ({ ...prev, defaultVoice: e.target.value }))}
              onBlur={() => void saveTts(ttsSettings, '已保存默认音色。')}
            />
          </label>
          <div className="ub-tts-voice-chips" role="group" aria-label="常用音色快选">
            {BUILTIN_OPENAI_TTS_VOICES.map((v) => (
              <button
                key={v.id}
                type="button"
                className="ub-tts-voice-chip"
                data-testid={`tts-voice-chip-${v.id}`}
                aria-pressed={ttsSettings.defaultVoice === v.id}
                onClick={() => {
                  tactile.select();
                  void saveTts({ ...ttsSettings, defaultVoice: v.id }, `已切换默认音色为 ${v.id}。`);
                }}
              >
                {v.label}
              </button>
            ))}
          </div>
          <div className="pref-pair">
            <label className="pref-stack" style={{ gap: 5 }}>
              <span className="pref-split" style={{ fontSize: 13 }}>
                <strong>语速</strong>
                <small className="ub-muted">{ttsSettings.speed.toFixed(2)}×</small>
              </span>
              <div className="ub-tts-speed-row">
                <input
                  type="range"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  data-testid="input-tts-speed"
                  value={ttsSettings.speed}
                  onChange={(e) => {
                    const speed = Number(e.target.value);
                    void saveTts({ ...ttsSettings, speed });
                  }}
                />
              </div>
            </label>
            <label className="pref-stack" style={{ gap: 5 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>音频格式</span>
              <select
                className="ub-select"
                data-testid="select-tts-format"
                value={ttsSettings.responseFormat}
                onChange={(e) =>
                  void saveTts(
                    { ...ttsSettings, responseFormat: e.target.value as TtsResponseFormat },
                    '已更新音频格式。',
                  )
                }
              >
                {TTS_RESPONSE_FORMATS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="pref-stack" style={{ gap: 5 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>语气与演绎指令（可选，适用于 gpt-4o-mini-tts 等）</span>
            <textarea
              className="ub-textarea"
              rows={2}
              data-testid="input-tts-instructions"
              value={ttsSettings.instructions}
              placeholder="例如：低沉克制的文学旁白腔调，对话随情绪自然起伏"
              onChange={(e) => setTtsSettings((prev) => ({ ...prev, instructions: e.target.value }))}
              onBlur={() => void saveTts(ttsSettings, '已保存语气指令。')}
            />
          </label>
          <button
            type="button"
            className="pref-switch"
            role="switch"
            aria-checked={ttsSettings.fallbackToSystemSpeech}
            data-testid="switch-tts-system-fallback"
            onClick={() => {
              const next = !ttsSettings.fallbackToSystemSpeech;
              tactile.toggle(next);
              void saveTts({ ...ttsSettings, fallbackToSystemSpeech: next });
            }}
          >
            <span>
              <strong>未配置语音 API 时按需回落系统朗读</strong>
              <small>仅在未启用自定义语音路线时兜底；已配置路线报错绝不静默降级。</small>
            </span>
            <i aria-hidden="true" />
          </button>

          <div className="pref-stack" style={{ gap: 8 }}>
            <strong style={{ fontSize: 13 }}>按角色绑定专属声线</strong>
            <div className="pref-pair">
              <input
                className="ub-input"
                data-testid="input-tts-cast-name"
                value={newCastKey}
                placeholder="角色名（如：林晚）"
                onChange={(e) => setNewCastKey(e.target.value)}
              />
              <input
                className="ub-input"
                data-testid="input-tts-cast-voice"
                value={newCastVoice}
                placeholder="声线 ID（如：shimmer）"
                onChange={(e) => setNewCastVoice(e.target.value)}
              />
            </div>
            <div>
              <button
                type="button"
                className="ub-btn ub-btn-pill"
                data-testid="btn-add-cast-voice"
                disabled={!newCastKey.trim() || !newCastVoice.trim()}
                onClick={() => {
                  const k = newCastKey.trim();
                  const v = newCastVoice.trim();
                  if (!k || !v) return;
                  tactile.select();
                  const nextMap = { ...ttsSettings.castVoiceMap, [k]: { voice: v } };
                  setNewCastKey('');
                  void saveTts({ ...ttsSettings, castVoiceMap: nextMap }, `已为「${k}」绑定声线 ${v}。`);
                }}
              >
                绑定角色声线
              </button>
            </div>
            {Object.entries(ttsSettings.castVoiceMap).length > 0 && (
              <div className="ub-7c-stack" style={{ gap: 6 }}>
                {Object.entries(ttsSettings.castVoiceMap).map(([speakerKey, binding]) => (
                  <div
                    key={speakerKey}
                    className="ub-7c-roster-item"
                    data-testid="tts-cast-voice-row"
                  >
                    <span style={{ flex: 1, fontSize: 13 }}>
                      <strong>{speakerKey}</strong> → <code>{binding.voice}</code>
                    </span>
                    <button
                      type="button"
                      className="ub-btn ub-btn-ghost"
                      onClick={() => {
                        const nextMap = { ...ttsSettings.castVoiceMap };
                        delete nextMap[speakerKey];
                        void saveTts({ ...ttsSettings, castVoiceMap: nextMap }, `已解除「${speakerKey}」声线绑定。`);
                      }}
                    >
                      移除
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          {ttsStatus && (
            <p role="status" className="pref-note" data-testid="tts-status-note">
              {ttsStatus}
            </p>
          )}
        </section>
      )}
      {routes.length > 0 && (
        <div className="pref-route-grid" data-count={routes.length}>
          {routes.map((profile, index) => {
            const roleTags = assignedRolesByProfile(profile.id);
            const effortShort = reasoningEffortLabel(profile.reasoningEffort).replace('Thinking: ', '');
            return (
              <article key={profile.id} className="pref-route" data-testid="model-route-item" data-enabled={profile.enabled}>
                <div className="pref-route-body">
                  <div className="pref-route-head">
                    <strong className="pref-route-title" data-testid={profile.label === profile.model ? 'route-model' : undefined}>
                      {profile.label}
                    </strong>
                    <span className="pref-badge" data-active={profile.enabled}>
                      {!profile.enabled ? '已停用' : vector ? '已授权' : roleTags.length > 0 ? roleTags.join(' / ') : profile === main ? '首选' :
                        kind === 'chat' && optionsState?.fallback ? '备用' : '可选'}
                    </span>
                  </div>
                  <div className="pref-route-chips">
                    <span className="pref-meta-chip">{profile.provider === 'gemini' ? 'Gemini' : 'OpenAI 兼容'}</span>
                    {profile.label !== profile.model && (
                      <span className="pref-meta-chip is-mono" data-testid="route-model">{profile.model}</span>
                    )}
                    {kind === 'chat' && (
                      <span className="pref-meta-chip">Thinking: {effortShort}</span>
                    )}
                  </div>
                  <p className="pref-path pref-route-url" title={profile.baseUrl}>{profile.baseUrl}</p>
                </div>
                <div className="pref-route-foot">
                  <div className="pref-route-tools">
                    {!vector && routes.length > 1 && <>
                      <button className="pref-icon-btn" aria-label={'上移' + profile.label} title="上移"
                        data-testid="route-up" disabled={busy || !index} onClick={() => move(index,-1)}><Ink name="up" size={15}/></button>
                      <button className="pref-icon-btn" aria-label={'下移' + profile.label} title="下移"
                        data-testid="route-down" disabled={busy || index === routes.length - 1}
                        onClick={() => move(index,1)}><Ink name="down" size={15}/></button>
                    </>}
                    <button
                      className="pref-tool-pill"
                      data-testid="route-clone-site"
                      title="复用此站点地址与密钥添加新模型"
                      disabled={busy}
                      onClick={() => {
                        tactile.tap();
                        edit({ cloneFrom: profile });
                        report('');
                      }}
                    >
                      <Ink name="add" size={14} />同站加模型
                    </button>
                    <button className="pref-tool-pill" data-testid="route-edit" disabled={busy}
                      onClick={() => {edit({previous:profile}); report('');}}><Ink name="edit" size={14}/>编辑</button>
                    <button className="pref-icon-btn pref-danger" data-testid="route-delete" title="删除" disabled={busy}
                      aria-label={'删除' + profile.label} onClick={() => ask({target:profile,remove:true})}>
                      <Ink name="remove" size={15}/>
                    </button>
                  </div>
                  <button className={`ub-btn ub-btn-pill pref-route-toggle-btn ${profile.enabled ? 'is-enabled' : ''}`} data-testid="route-toggle" disabled={busy}
                    onClick={() => toggle(profile)}>
                    {vector ? profile.enabled ? '撤销授权' : '核对并启用' : profile.enabled ? '停用' : '启用'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
    {kind === 'chat' && (
      <section className="pref-card pref-stack" data-testid="transport-settings-card">
        <div className="pref-card-head">
          <div>
            <h3>流式与超时控制</h3>
            <p className="ub-muted">
              控制主叙事与幕后整理的网络传输方式。填 0 或留空即代表不限制，绝不擅自截断长生成。
            </p>
          </div>
          <span className="pref-kicker-pill">
            {transportState.streamEnabled ? 'SSE 流式' : '整包 JSON'}
          </span>
        </div>

        <button
          type="button"
          className="pref-switch pref-switch-compact"
          role="switch"
          aria-checked={transportState.streamEnabled}
          aria-label="流式传输（边生成边显示）"
          data-testid="switch-transport-stream"
          disabled={busy}
          onClick={() => {
            const next = !transportState.streamEnabled;
            tactile.toggle(next);
            void saveTransport(
              { streamEnabled: next },
              next ? '已开启 SSE 流式传输。' : '已切换为非流式整包 JSON 返回。',
            );
          }}
        >
          <span>
            <strong>流式传输（SSE 边生成边显示）</strong>
            <small>
              {transportState.streamEnabled
                ? '实时流式输出正文与思考过程，推荐日常使用。'
                : '关闭后改用非流式整包 JSON 返回，适合不兼容 SSE 的中转站；首字超时仅在流式模式生效。'}
            </small>
          </span>
          <i aria-hidden="true" />
        </button>

        <div className="pref-timeout-grid">
          <div className={`pref-timeout-tile ${!transportState.streamEnabled ? 'is-dimmed' : ''}`}>
            <div className="pref-timeout-tile-head">
              <strong>首字超时（秒）</strong>
              <span className="pref-timeout-val">
                {!transportState.streamEnabled
                  ? '仅流式生效'
                  : transportState.firstTokenTimeoutSec
                    ? `${transportState.firstTokenTimeoutSec}s`
                    : '不限'}
              </span>
            </div>
            <div className="pref-timeout-chips" role="group" aria-label="首字超时快捷档位">
              {FIRST_TOKEN_PRESETS.map((preset) => {
                const active = transportState.firstTokenTimeoutSec === preset.value;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`pref-mini-chip ${active ? 'is-active' : ''}`}
                    aria-pressed={active}
                    disabled={busy || !transportState.streamEnabled}
                    onClick={() => {
                      tactile.select();
                      void saveTransport({ firstTokenTimeoutSec: preset.value });
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <label className="pref-timeout-input-row">
              <span>自定义秒数</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={5}
                className="ub-input"
                data-testid="input-first-token-timeout"
                placeholder="不限"
                disabled={busy || !transportState.streamEnabled}
                value={firstTokenInput}
                onChange={(e) => setFirstTokenInput(e.target.value)}
                onBlur={() => {
                  const trimmed = firstTokenInput.trim();
                  const parsed = trimmed === '' || Number(trimmed) <= 0 ? null : Math.round(Number(trimmed));
                  void saveTransport({ firstTokenTimeoutSec: Number.isFinite(parsed as number) ? parsed : null });
                }}
              />
            </label>
          </div>

          <div className="pref-timeout-tile">
            <div className="pref-timeout-tile-head">
              <strong>全部超时（秒）</strong>
              <span className="pref-timeout-val">
                {transportState.totalTimeoutSec ? `${transportState.totalTimeoutSec}s` : '不限'}
              </span>
            </div>
            <div className="pref-timeout-chips" role="group" aria-label="全部超时快捷档位">
              {TOTAL_TIMEOUT_PRESETS.map((preset) => {
                const active = transportState.totalTimeoutSec === preset.value;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`pref-mini-chip ${active ? 'is-active' : ''}`}
                    aria-pressed={active}
                    disabled={busy}
                    onClick={() => {
                      tactile.select();
                      void saveTransport({ totalTimeoutSec: preset.value });
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <label className="pref-timeout-input-row">
              <span>自定义秒数</span>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={30}
                className="ub-input"
                data-testid="input-total-timeout"
                placeholder="不限"
                disabled={busy}
                value={totalTimeoutInput}
                onChange={(e) => setTotalTimeoutInput(e.target.value)}
                onBlur={() => {
                  const trimmed = totalTimeoutInput.trim();
                  const parsed = trimmed === '' || Number(trimmed) <= 0 ? null : Math.round(Number(trimmed));
                  void saveTransport({ totalTimeoutSec: Number.isFinite(parsed as number) ? parsed : null });
                }}
              />
            </label>
          </div>
        </div>
      </section>
    )}
    <section className="pref-card pref-stack">
      <div className="pref-card-head">
        <div>
          <h3>剧场辅助</h3>
          <p className="ub-muted">所有增强默认严格故障隔离，纯酒馆模式下自动关闭。</p>
        </div>
      </div>
      {unavailable ? <p className="pref-error">未能读取辅助开关。
        <button className="ub-btn" onClick={() => retry(n => n+1)}>重新读取</button>
      </p> : !optionsState ? <p className="ub-muted">正在读取…</p> :
        <div className="pref-assist-grid">
          {(Object.keys(options) as (keyof AssistanceSettings)[]).map(name =>
            <button key={name} className="pref-assist-tile pref-switch" role="switch" aria-checked={optionsState[name]}
              aria-label={options[name][0]} data-testid={'assistance-' + name}
              disabled={busy} onClick={() => configure(name)}>
              <span className="pref-assist-copy">
                <strong>{options[name][0]}</strong>
                <small>{options[name][1]}</small>
              </span>
              <i aria-hidden="true"/>
            </button>,
          )}
        </div>
      }
    </section>
    {editor && <RouteEditor {...props} purpose={kind} previous={editor.previous} cloneFrom={editor.cloneFrom}
      close={() => edit(undefined)} saved={() => {
        edit(undefined);
        report(vector ? '路线已保存，尚未授权。' : '模型路线已保存。');
      }}/>}
    {review && <SettingsSheet title={review.remove ? '删除路线及其密钥？' : '授权远程检索？'}
      compact busy={busy} dismiss={() => ask(undefined)}
      actions={<>
        <button className="ub-btn" disabled={busy} onClick={() => ask(undefined)}>取消</button>
        <button className={'ub-btn ' + (review.remove ? 'pref-danger' : 'ub-btn-primary')}
          data-testid="route-confirm" disabled={busy} onClick={() => void run(
            () => review.remove ? profileStore.deleteProfile(review.target.id) : profileStore.setEnabled(review.target.id,true),
            review.remove ? '已删除路线。' : '已启用远程检索，可随时撤销授权。',
          )}>{review.remove ? '确认删除' : '允许发送并启用'}</button>
      </>}>
      <strong>{review.target.label}{review.target.label !== review.target.model && ' · ' + review.target.model}</strong>
      <p className="pref-path">{review.remove ? review.target.baseUrl : deriveEmbeddingUrl(review.target.baseUrl)}</p>
      {review.remove ? <p>已保存的故事和图像会保留。删除后无法恢复此路线。</p> : <>
        <p>每次普通发言前，以上地址会收到本轮行动、已读范围内全部可召回的原著片段，以及本局可用的全部启用资料正文。内容可能含隐私，检索可能单独计费。</p>
        <p className="ub-muted">仅使用这条路线的密钥。即使之后取消或生成失败，也可能已扣费。重生成和纯酒馆不会请求向量服务。服务出错时回到本机检索。</p>
        {main && <p className="pref-note">本次启用将替换「{main.label}」的授权。</p>}
      </>}
    </SettingsSheet>}
  </>;
}
