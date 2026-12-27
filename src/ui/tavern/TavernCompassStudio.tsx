/**
 * TavernCompassStudio (Stage 6D) — "星轨水晶罗盘" Module Workspace.
 *
 * Consolidates Model API Routes, Cinema Director Defaults & Local Tavern Connection under one
 * luminous workshop workspace by directly mounting and reusing `ModelRoutes` and
 * `CinemaDirectorSettings` from `src/ui/settings/` (zero code duplication, 100% real-time
 * bidirectional state sync with Settings).
 */

import React, { useEffect, useState } from 'react';
import { SlidingSegmented, YueSealBadge } from '@ui/components/primitives/index.js';
import type { SettingsViewProps } from '@ui/settings/SettingsView.js';
import { ModelRoutes } from '@ui/settings/ModelRoutes.js';
import { CinemaDirectorSettings } from '@ui/settings/CinemaDirectorSettings.js';
import { RequestLogCenter } from '@ui/settings/RequestLogCenter.js';
import '@ui/settings/settings.css';

export type CompassTab = 'routes' | 'cinema' | 'connect' | 'logs';

export interface TavernCompassStudioProps {
  settingsProps: SettingsViewProps;
  initialTab?: CompassTab;
  tabNonce?: number;
}

export const TavernCompassStudio: React.FC<TavernCompassStudioProps> = ({
  settingsProps,
  initialTab = 'routes',
  tabNonce = 0,
}) => {
  const [tab, setTab] = useState<CompassTab>(initialTab);
  useEffect(() => {
    if (tabNonce > 0) {
      setTab(initialTab);
    }
  }, [initialTab, tabNonce]);
  const { profiles } = settingsProps;

  const chatRoutes = profiles.filter((p) => (p.purpose ?? 'chat') === 'chat');
  const imageRoutes = profiles.filter((p) => p.purpose === 'image');
  const ttsRoutes = profiles.filter((p) => p.purpose === 'tts');
  const embeddingRoutes = profiles.filter((p) => p.purpose === 'embedding');
  const activeChat = chatRoutes.find((p) => p.enabled);
  const activeImage = imageRoutes.find((p) => p.enabled);
  const activeTts = ttsRoutes.find((p) => p.enabled);
  const activeEmbed = embeddingRoutes.find((p) => p.enabled);

  return (
    <div className="wk-compass-studio" data-testid="workshop-compass-studio">
      <div className="wk-module-subnav">
        <SlidingSegmented<CompassTab>
          label="星轨罗盘分区"
          value={tab}
          options={[
            { value: 'routes', label: '模型路由', testId: 'compass-tab-routes' },
            { value: 'cinema', label: '生图导演', testId: 'compass-tab-cinema' },
            { value: 'logs', label: '日志中心', testId: 'compass-tab-logs' },
            { value: 'connect', label: '酒馆连接', testId: 'compass-tab-connect' },
          ]}
          onChange={setTab}
        />
      </div>

      {tab === 'routes' && (
        <div className="prefs wk-settings-embed" data-testid="workshop-compass-routes-host">
          <ModelRoutes {...settingsProps} />
        </div>
      )}

      {tab === 'cinema' && (
        <div className="prefs wk-settings-embed" data-testid="workshop-compass-cinema-host">
          <CinemaDirectorSettings {...settingsProps} />
        </div>
      )}

      {tab === 'logs' && settingsProps.requestLogStore && (
        <div className="prefs wk-settings-embed" data-testid="workshop-compass-logs-host">
          <RequestLogCenter
            store={settingsProps.requestLogStore}
            sessions={settingsProps.sessions}
            activeSessionId={settingsProps.activeSessionId}
          />
        </div>
      )}

      {tab === 'connect' && (
        <div className="wk-stack" data-testid="workshop-compass-connect-host">
          <section className="wk-paper wk-connect-card">
            <div className="wk-ext-hero-head">
              <YueSealBadge tone="ink" size={40} selected>
                <svg viewBox="0 0 24 24" width={19} height={19} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="8.5" />
                  <polygon points="15.8 8.2 13.7 13.7 8.2 15.8 10.3 10.3 15.8 8.2" />
                </svg>
              </YueSealBadge>
              <div className="wk-fit">
                <h3 className="wk-title">原生直连与酒馆生态协议</h3>
                <p className="wk-meta">
                  全部 API 密钥仅存于本机安全密钥库（Keychain / KeyStore），通过 UnboundBridge 原生流式字节通道直连，无云端中转。
                </p>
              </div>
              <span className="wk-ext-status-pill is-ready">原生 SSE</span>
            </div>

            <div className="wk-connect-grid">
              <article className="wk-connect-item">
                <span className="wk-connect-kicker">文字对话主路由</span>
                <strong>{activeChat ? `${activeChat.label}` : '尚未启用文字路线'}</strong>
                <small className="wk-meta">
                  {activeChat ? `${activeChat.model} · ${activeChat.baseUrl}` : '支持 OpenAI 兼容、Gemini 及局域网明文 HTTP 服务'}
                </small>
              </article>

              <article className="wk-connect-item">
                <span className="wk-connect-kicker">生图导演主路由</span>
                <strong>{activeImage ? `${activeImage.label}` : '尚未启用生图路线'}</strong>
                <small className="wk-meta">
                  {activeImage ? `${activeImage.model} · ${activeImage.baseUrl}` : '无框影院分镜与人物定妆按需触发'}
                </small>
              </article>

              <article className="wk-connect-item">
                <span className="wk-connect-kicker">自定义语音（TTS）</span>
                <strong>{activeTts ? `${activeTts.label}` : '未配置自定义语音'}</strong>
                <small className="wk-meta">
                  {activeTts
                    ? `${activeTts.model} · ${activeTts.baseUrl}`
                    : 'OpenAI 兼容 /v1/audio/speech，支持按角色绑定声线'}
                </small>
              </article>

              <article className="wk-connect-item">
                <span className="wk-connect-kicker">向量检索授权</span>
                <strong>{activeEmbed ? `${activeEmbed.label}` : '纯本机检索（零外发）'}</strong>
                <small className="wk-meta">
                  {activeEmbed ? `${activeEmbed.model} · 已显式授权` : '启用远程 Embedding 前须经明文端点核对'}
                </small>
              </article>
            </div>

            <div className="wk-row">
              <button
                type="button"
                className="ub-btn ub-btn-primary ub-btn-pill"
                data-testid="btn-compass-manage-routes"
                onClick={() => setTab('routes')}
              >
                前往管理模型路线
              </button>
              <button
                type="button"
                className="ub-btn ub-btn-pill"
                data-testid="btn-compass-open-cinema"
                onClick={() => setTab('cinema')}
              >
                调整导演取景默认
              </button>
            </div>
          </section>

          <section className="wk-paper wk-connect-card">
            <h3 className="wk-title">局域网酒馆与本地推理接入说明</h3>
            <p className="wk-meta">
              如需连接同一 Wi-Fi 下电脑端运行的 SillyTavern 反代、Ollama、LM Studio 或 vLLM OpenAI 兼容端点，直接在「模型路由」中填写局域网 IP 地址（如 <code>http://192.168.x.x:11434/v1</code>）并完成单端点明文确认即可，修改地址时不会静默带走旧密钥。
            </p>
          </section>
        </div>
      )}
    </div>
  );
};
