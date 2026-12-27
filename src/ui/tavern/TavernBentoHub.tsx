/**
 * TavernBentoHub — Editorial Tactile Bento Grid for 酒馆工坊.
 *
 * Replaces the heavy 3D miniature workbench with a clean, breathable, magazine-grade
 * Bento card matrix featuring:
 * - Smart auto-detect local file import bar (PNG / JSON / TXT / MD)
 * - Row 1 Full-Width Hero Card: 角色画廊 with real fanned portrait deck preview
 * - Row 2 Paired Cards: 世界书与资料库 × 预设 · 正则 · 采样
 * - Row 3 Paired Cards: 模型与生图路由 × 酒馆规则与扩展
 */

import React, { useRef } from 'react';
import type { WorkbenchArtifactId } from '@core/tavern/workbench3dLogic.js';
import type { WorkbenchCardPreviewInput } from '@ui/sanctuary3d/CharacterCardTextureCache.js';
import { YueSealBadge } from '@ui/components/primitives/index.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';

export interface TavernBentoCounts {
  cards: number;
  worldBooks: number;
  bankDocs: number;
  presets: number;
  regexScripts: number;
  quickReplies: number;
  enabledRoutes: number;
  activeChatModel?: string;
  pureTavernDefault: boolean;
}

export interface TavernBentoHubProps {
  cards: WorkbenchCardPreviewInput[];
  counts: TavernBentoCounts;
  onOpenArtifact: (id: WorkbenchArtifactId) => void;
  onQuickImportFile: (file: File) => Promise<void>;
  importing?: boolean;
  busy?: boolean;
}

function BentoGlyph({ id, size = 19 }: { id: WorkbenchArtifactId; size?: number }) {
  switch (id) {
    case 'cards':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="6" y="3" width="12" height="17" rx="2" />
          <path d="M3 7v11a2 2 0 0 0 2 2h1" />
          <circle cx="12" cy="10" r="2.2" />
          <path d="M9 16c.8-1.6 5.2-1.6 6 0" />
        </svg>
      );
    case 'lore':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v17H6.5A2.5 2.5 0 0 0 4 22V5.5z" />
          <path d="M8 7h7M8 11h5" />
          <path d="M14.5 15v6l1.75-1.4L18 21v-6" />
        </svg>
      );
    case 'tuning':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h16" />
          <circle cx="9" cy="6" r="2" fill="var(--ub-bg-surface)" />
          <circle cx="15" cy="12" r="2" fill="var(--ub-bg-surface)" />
          <circle cx="11" cy="18" r="2" fill="var(--ub-bg-surface)" />
        </svg>
      );
    case 'extensions':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z" />
          <path d="M12 2.8v9.2m0 0 8-4.6m-8 4.6-8-4.6m8 4.6v9.2" />
        </svg>
      );
    case 'compass':
      return (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" />
          <polygon points="15.8 8.2 13.7 13.7 8.2 15.8 10.3 10.3 15.8 8.2" />
          <circle cx="12" cy="12" r="1.1" fill="currentColor" />
        </svg>
      );
  }
}

export const TavernBentoHub: React.FC<TavernBentoHubProps> = ({
  cards,
  counts,
  onOpenArtifact,
  onQuickImportFile,
  importing = false,
  busy = false,
}) => {
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const featuredCards = cards.slice(0, 3);

  const openModule = (id: WorkbenchArtifactId) => {
    tactile.select();
    onOpenArtifact(id);
  };

  return (
    <div className="wk-bento-wrap" data-testid="workshop-bento-hub">
      {/* Compact Smart Import Ribbon */}
      <div className="wk-bento-import-bar ub-yue-paper">
        <div className="wk-bento-import-copy">
          <strong>智能导入酒馆资产</strong>
          <small>自动识别角色卡 PNG / JSON、世界书、预设、正则、快捷回复与参考资料</small>
        </div>
        <button
          type="button"
          className="ub-btn ub-btn-primary ub-btn-pill wk-bento-import-btn"
          data-testid="btn-workbench-quick-import"
          disabled={importing || busy}
          onClick={() => {
            tactile.tap();
            quickInputRef.current?.click();
          }}
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 4v11m0-11-4 4m4-4 4 4" />
            <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
          <span>{importing ? '识别中…' : '选择文件'}</span>
        </button>
        <input
          ref={quickInputRef}
          type="file"
          hidden
          accept=".png,.json,.txt,.md,application/json,image/png,text/plain,text/markdown"
          data-testid="input-workbench-quick-import"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) void onQuickImportFile(file);
          }}
        />
      </div>

      {/* Editorial Bento Grid */}
      <div className="wk-bento-grid" role="list" aria-label="酒馆工坊模块">
        {/* Row 1: Full-width Hero Card — 角色画廊 with Real Fanned Portrait Deck */}
        <button
          type="button"
          role="listitem"
          className="wk-bento-card wk-bento-hero ub-yue-paper"
          data-testid="workbench-card-cards"
          onClick={() => openModule('cards')}
        >
          <div className="wk-bento-hero-copy">
            <div className="wk-bento-card-head">
              <YueSealBadge tone="gilt" size={38} selected>
                <BentoGlyph id="cards" size={18} />
              </YueSealBadge>
              <div className="wk-bento-titles">
                <span className="wk-bento-kicker">角色画廊</span>
                <strong>
                  {counts.cards > 0 ? `已收录 ${counts.cards} 张角色卡` : '收纳你的第一张角色卡'}
                </strong>
              </div>
            </div>
            <p className="wk-bento-desc">
              兼容 SillyTavern V1/V2/V3 角色卡（PNG / JSON），完整保留立绘、多开场白、内嵌世界书与扩展字段。
            </p>
            <div className="wk-bento-foot">
              <span className="wk-bento-pill">
                {counts.cards > 0 ? `${counts.cards} 张可入戏` : '待收录角色'}
              </span>
              <span className="wk-bento-enter">
                进入画廊
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </span>
            </div>
          </div>

          {/* Fanned Portrait Cards Preview */}
          <div className="wk-bento-fan" aria-hidden="true">
            {featuredCards.length > 0 ? (
              featuredCards.map((card, idx) => {
                const initial = (card.name.trim()[0] || '角').toUpperCase();
                return (
                  <div
                    key={card.id}
                    className={`wk-bento-fan-card is-slot-${idx} is-count-${featuredCards.length}`}
                  >
                    {card.avatarDataUrl ? (
                      <img src={card.avatarDataUrl} alt="" className="wk-bento-fan-img" />
                    ) : (
                      <div className="wk-bento-fan-mono">
                        <span className="wk-bento-fan-glyph">{initial}</span>
                        <small>{card.name}</small>
                      </div>
                    )}
                    <span className="wk-bento-fan-rim" />
                  </div>
                );
              })
            ) : (
              <>
                <div className="wk-bento-fan-card is-empty is-slot-0 is-count-2">
                  <span className="wk-bento-fan-empty-mark">V3</span>
                </div>
                <div className="wk-bento-fan-card is-empty is-slot-1 is-count-2">
                  <span className="wk-bento-fan-empty-glyph">角</span>
                  <small>待入画册</small>
                </div>
              </>
            )}
          </div>
        </button>

        {/* Row 2 Left: 世界书与资料库 */}
        <button
          type="button"
          role="listitem"
          className="wk-bento-card ub-yue-paper"
          data-testid="workbench-card-lore"
          onClick={() => openModule('lore')}
        >
          <div className="wk-bento-card-head">
            <YueSealBadge tone="jade" size={38}>
              <BentoGlyph id="lore" size={18} />
            </YueSealBadge>
            <div className="wk-bento-titles">
              <span className="wk-bento-kicker">典籍与设定</span>
              <strong>世界书与资料库</strong>
            </div>
            <svg className="wk-bento-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </div>
          <p className="wk-bento-desc">管理多世界书关键词触发、常驻条目与本地参考资料文档。</p>
          <div className="wk-bento-foot">
            <span className="wk-bento-pill">
              {counts.worldBooks} 世界书 · {counts.bankDocs} 资料
            </span>
          </div>
        </button>

        {/* Row 2 Right: 预设 · 正则 · 采样 */}
        <button
          type="button"
          role="listitem"
          className="wk-bento-card ub-yue-paper"
          data-testid="workbench-card-tuning"
          onClick={() => openModule('tuning')}
        >
          <div className="wk-bento-card-head">
            <YueSealBadge tone="gilt" size={38}>
              <BentoGlyph id="tuning" size={18} />
            </YueSealBadge>
            <div className="wk-bento-titles">
              <span className="wk-bento-kicker">文风与编排</span>
              <strong>预设 · 正则 · 采样</strong>
            </div>
            <svg className="wk-bento-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </div>
          <p className="wk-bento-desc">导入酒馆预设、调整提示词顺序、正则清洗、快捷回复与采样参数。</p>
          <div className="wk-bento-foot">
            <span className="wk-bento-pill">
              {counts.presets} 预设 · {counts.regexScripts} 正则 · {counts.quickReplies} 快捷
            </span>
          </div>
        </button>

        {/* Row 3 Left: 模型与生图路由 */}
        <button
          type="button"
          role="listitem"
          className="wk-bento-card ub-yue-paper"
          data-testid="workbench-card-compass"
          onClick={() => openModule('compass')}
        >
          <div className="wk-bento-card-head">
            <YueSealBadge tone="cinnabar" size={38}>
              <BentoGlyph id="compass" size={18} />
            </YueSealBadge>
            <div className="wk-bento-titles">
              <span className="wk-bento-kicker">推理与影像</span>
              <strong>模型与生图路由</strong>
            </div>
            <svg className="wk-bento-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </div>
          <p className="wk-bento-desc">配置 OpenAI / Claude / 局域网原生流式路线，以及剧情分镜生图导演。</p>
          <div className="wk-bento-foot">
            <span className={`wk-bento-pill ${counts.enabledRoutes > 0 ? 'is-live' : ''}`}>
              {counts.enabledRoutes > 0 && <i className="wk-bento-live-dot" aria-hidden="true" />}
              {counts.activeChatModel
                ? counts.activeChatModel
                : counts.enabledRoutes > 0
                  ? `${counts.enabledRoutes} 条路线已启用`
                  : '待配置模型路线'}
            </span>
          </div>
        </button>

        {/* Row 3 Right: 酒馆规则与扩展 */}
        <button
          type="button"
          role="listitem"
          className="wk-bento-card ub-yue-paper"
          data-testid="workbench-card-extensions"
          onClick={() => openModule('extensions')}
        >
          <div className="wk-bento-card-head">
            <YueSealBadge tone="azure" size={38}>
              <BentoGlyph id="extensions" size={18} />
            </YueSealBadge>
            <div className="wk-bento-titles">
              <span className="wk-bento-kicker">兼容与沙盒</span>
              <strong>酒馆规则与扩展</strong>
            </div>
            <svg className="wk-bento-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </div>
          <p className="wk-bento-desc">切换纯酒馆默认兼容模式、管理安全沙盒卡片与扩展接口。</p>
          <div className="wk-bento-foot">
            <span className="wk-bento-pill">
              {counts.pureTavernDefault ? '纯酒馆默认 · 沙盒就绪' : '增强可配 · 沙盒就绪'}
            </span>
          </div>
        </button>
      </div>
    </div>
  );
};
