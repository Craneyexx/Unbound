import { memo, useCallback, useMemo, useState } from 'react';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import type { ScheduledTaskFloorDisplayRange } from '@core/tavern/scheduledTasks.js';
import type {
  TavernHostRpcRequest,
  TavernHostRpcResponse,
} from '@core/tavern/tavernHostRuntime.js';
import {
  matchesCinemaShotForTurn,
  type CinemaGalleryStore,
  type CinemaShotRecord,
} from '@core/theater/cinemaDirector.js';
import {
  countNarrativeActs,
  getNarrativeActNumber,
  isOpeningTurn,
} from '@core/theater/actNumbering.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { combineTurnThoughtView } from '@core/theater/thoughtPanelParser.js';
import type { StoryDialogueStyle } from '@core/theater/storyVisualTheme.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import { SandboxedHtmlCard } from '@ui/sandbox/SandboxedHtmlCard.js';
import { InlineShots, type CinemaTarget } from './CinemaStudio.js';
import { GreetingSwitcher } from './GreetingSwitcher.js';
import { Icon } from './StageUI.js';
import { createDisplayMacroExpander, StageText } from './StageText.js';
import './continuity7d.css';

export type TurnCommand = 'resume' | 'regenerate' | 'more' | 1 | -1;
interface Props {
  s: TheaterSession;
  card?: TavernCharacterCard;
  regexScripts: TavernRegexScript[];
  globalVars: Record<string, string>;
  cinemaStore: CinemaGalleryStore;
  shotsByTurn: Map<string, CinemaShotRecord[]>;
  pending?: ChatTurnMessage;
  busy: boolean;
  speakingTurnId?: string | null;
  ttsLoadingTurnId?: string | null;
  onSpeakTurn?: (turn: ChatTurnMessage) => void;
  onCommand: (index: number, command: TurnCommand) => void;
  onSelectOpeningGreeting?: (nextIndex: number) => void;
  cinema: (target: CinemaTarget) => void;
  suggest: (value: string) => void;
  setVar: (key: string, value: string) => void;
  inlineHtmlRenderEnabled?: boolean;
  allowExternalCdn?: boolean;
  currentDraft?: string;
  extensionSettings?: Record<string, unknown>;
  virtualStorage?: Record<string, string>;
  onReplaceDraft?: (text: string) => void;
  onSendDirect?: (text: string) => void;
  onSaveExtensionSettings?: (next: Record<string, unknown>) => void;
  renderDepth?: number;
  ignoreHiddenFloors?: boolean;
  codeBlockCollapseMode?: 'all' | 'frontend_only' | 'none';
  allowStreamingHtmlRender?: boolean;
  dialogueStyle?: StoryDialogueStyle;
  floorDisplayRange?: ScheduledTaskFloorDisplayRange;
  hostBridge?: (req: TavernHostRpcRequest) => Promise<TavernHostRpcResponse>;
}

const TurnThoughtCard = memo(function TurnThoughtCard({
  turn,
  s,
  card,
  depth,
  regexScripts,
  globalVars,
  streaming,
  suggest,
  setVar,
}: {
  turn: ChatTurnMessage;
  s: TheaterSession;
  card?: TavernCharacterCard;
  depth: number;
  regexScripts: TavernRegexScript[];
  globalVars: Record<string, string>;
  streaming: boolean;
  suggest: (value: string) => void;
  setVar: (key: string, value: string) => void;
  inlineHtmlRenderEnabled?: boolean;
  allowExternalCdn?: boolean;
  currentDraft?: string;
  extensionSettings?: Record<string, unknown>;
  virtualStorage?: Record<string, string>;
  onReplaceDraft?: (text: string) => void;
  onSendDirect?: (text: string) => void;
  onSaveExtensionSettings?: (next: Record<string, unknown>) => void;
  renderDepth?: number;
  ignoreHiddenFloors?: boolean;
  codeBlockCollapseMode?: 'all' | 'frontend_only' | 'none';
  allowStreamingHtmlRender?: boolean;
  dialogueStyle?: StoryDialogueStyle;
  floorDisplayRange?: ScheduledTaskFloorDisplayRange;
  hostBridge?: (req: TavernHostRpcRequest) => Promise<TavernHostRpcResponse>;
}) {
  const [open, setOpen] = useState(false);
  const [showPresetPanels, setShowPresetPanels] = useState(false);

  const view = useMemo(() => {
    const expandMacros = createDisplayMacroExpander({ s, card, globalVars });
    return combineTurnThoughtView({
      rawReasoning: turn.reasoning,
      rawContent: turn.content,
      streaming,
      regexScripts,
      depth,
      expandMacros,
    });
  }, [card, depth, globalVars, regexScripts, s, streaming, turn.content, turn.reasoning]);

  if (!view.reasoningText && view.presetPanels.length === 0) return null;

  const summaryText = view.isStreamingThinking
    ? `思考中（${view.charCount} 字）…`
    : `思考过程（${view.charCount} 字）`;

  return (
    <div
      className={'ub-thought-card' + (open ? ' is-open' : '')}
      data-testid="turn-thought-card"
      data-streaming-thinking={view.isStreamingThinking ? 'true' : 'false'}
    >
      <button
        type="button"
        className="ub-thought-summary"
        data-testid="btn-toggle-thought-card"
        aria-expanded={open}
        onClick={() => {
          tactile.tap();
          setOpen((prev) => !prev);
        }}
      >
        <span className="ub-thought-chevron" aria-hidden="true">
          <Icon name="next" size={13} />
        </span>
        <span
          className={'ub-thought-dot' + (view.isStreamingThinking ? ' is-streaming' : '')}
          aria-hidden="true"
        />
        <span className="ub-thought-label">{summaryText}</span>
        {view.presetPanels.length > 0 && (
          <span className="ub-thought-panel-pill" data-testid="thought-preset-panel-badge">
            预设面板 {view.presetPanels.length}
          </span>
        )}
      </button>

      {open && (
        <div className="ub-thought-body" data-testid="turn-thought-body">
          {view.reasoningText && (
            <pre className="ub-thought-pre">{view.reasoningText}</pre>
          )}
          {view.presetPanels.length > 0 && (
            <div className="ub-preset-thought-wrap">
              <button
                type="button"
                className="ub-preset-thought-toggle"
                data-testid="btn-toggle-preset-thought-panel"
                aria-expanded={showPresetPanels}
                onClick={() => {
                  tactile.select();
                  setShowPresetPanels((prev) => !prev);
                }}
              >
                <Icon name={showPresetPanels ? 'down' : 'next'} size={13} />
                {showPresetPanels
                  ? '收起预设思考面板'
                  : `展开预设思考面板（${view.presetPanels.length}）`}
              </button>
              {showPresetPanels &&
                view.presetPanels.map((panel, pIdx) => (
                  <SandboxedHtmlCard
                    key={`${turn.id}_tp_${turn.swipeIndex}_${pIdx}`}
                    html={panel.html}
                    label={panel.label}
                    sessionVars={s.localVars}
                    onSuggestDraft={suggest}
                    onSetSessionVar={setVar}
                  />
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

// A new draft character doesn't touch the transcript. While a response is
// streaming, only its row changes. A regenerated turn occupies its original
// position, so following rows and sandbox documents keep their identity.
export const StageTranscript = memo(function StageTranscript({
  s,
  card,
  regexScripts,
  globalVars,
  cinemaStore,
  shotsByTurn,
  pending,
  busy,
  speakingTurnId,
  ttsLoadingTurnId,
  onSpeakTurn,
  onCommand,
  onSelectOpeningGreeting,
  cinema,
  suggest,
  setVar,
  inlineHtmlRenderEnabled = true,
  allowExternalCdn = true,
  currentDraft = '',
  extensionSettings,
  virtualStorage,
  onReplaceDraft,
  onSendDirect,
  onSaveExtensionSettings,
  renderDepth = 0,
  ignoreHiddenFloors = false,
  codeBlockCollapseMode = 'frontend_only',
  allowStreamingHtmlRender = false,
  dialogueStyle = 'script',
  floorDisplayRange = 'all',
  hostBridge,
}: Props) {
  const [expandedAllFloors, setExpandedAllFloors] = useState(false);
  const pendingId = pending?.id;
  const position = useMemo(
    () => (pendingId ? s.messages.findIndex((turn) => turn.id === pendingId) : -1),
    [pendingId, s.messages],
  );
  const count = s.messages.length + (pending && position < 0 ? 1 : 0);
  const lastAssistantIndex = useMemo(() => {
    for (let i = s.messages.length - 1; i >= 0; i -= 1) {
      if (s.messages[i].role === 'assistant') return i;
    }
    return -1;
  }, [s.messages]);
  const totalActsBeforePending = useMemo(() => countNarrativeActs(s.messages), [s.messages]);
  const minHtmlTurnIndex = useMemo(() => {
    if (!renderDepth || renderDepth <= 0) return 0;
    let seen = 0;
    for (let i = s.messages.length - 1; i >= 0; i -= 1) {
      if (ignoreHiddenFloors && s.messages[i].role === 'system') continue;
      seen += 1;
      if (seen >= renderDepth) return i;
    }
    return 0;
  }, [ignoreHiddenFloors, renderDepth, s.messages]);
  const render = useCallback(
    (turn: ChatTurnMessage, idx: number, loading = false) => {
      const ai = turn.role === 'assistant';
      const allowHtmlForTurn =
        inlineHtmlRenderEnabled &&
        !(ignoreHiddenFloors && turn.role === 'system') &&
        (renderDepth <= 0 || idx >= minHtmlTurnIndex || loading);
      const reel = loading ? undefined : shotsByTurn.get(turn.id);
      const sceneShots = reel?.filter((shot) => matchesCinemaShotForTurn(shot, turn));
      const contentProps = { s, turn, depth: count - idx - 1, card, globalVars, regexScripts };
      const showOpeningSwitcher =
        idx === 0 &&
        ai &&
        !loading &&
        s.messages.length === 1 &&
        turn.swipes.length > 1 &&
        Boolean(onSelectOpeningGreeting);
      const isOpening = isOpeningTurn(turn, idx);
      const actNumber = ai
        ? isOpening
          ? null
          : loading && position < 0
            ? totalActsBeforePending + 1
            : getNarrativeActNumber(s.messages, idx) ?? totalActsBeforePending + 1
        : null;
      const isHidden = turn.hiddenFromAi === true;
      const showOpeningMasthead =
        idx === 0 &&
        ai &&
        (isOpening || actNumber === 1) &&
        !loading &&
        !s.pureTavernMode &&
        !/^\s*<!doctype|^\s*<html/i.test(turn.content);
      const showOpeningQuickStrip =
        showOpeningMasthead && s.messages.length === 1 && !busy;
      return (
        <article
          key={s.id + ':' + turn.id}
          className={'ub-turn ub-turn-' + turn.role + (isHidden ? ' is-hidden-from-ai' : '')}
          data-testid="theater-turn"
          data-turn-index={idx}
          data-act-number={actNumber ?? undefined}
          data-hidden-from-ai={isHidden ? 'true' : undefined}
        >
          {showOpeningMasthead && (
            <div className="st-opening-masthead" data-testid="opening-act1-masthead">
              <div className="st-opening-masthead-rule" aria-hidden="true" />
              <div className="st-opening-masthead-body">
                <span className="st-opening-masthead-kicker">
                  {isOpening ? '卷首 · 序幕' : '卷首 · 第一幕'}
                </span>
                <strong className="st-opening-masthead-title">{s.title}</strong>
                {(s.canon?.chapterTitle || s.protagonistProfile?.name) && (
                  <small className="st-opening-masthead-meta">
                    {[
                      s.canon?.chapterTitle ? `切入：${s.canon.chapterTitle}` : '',
                      s.protagonistProfile?.name ? `主角：${s.protagonistProfile.name}` : '',
                      s.protagonistProfile?.realm?.name ?? '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                )}
              </div>
              <div className="st-opening-masthead-rule" aria-hidden="true" />
            </div>
          )}
          <div className="st-byline">
            <span>{turn.role === 'user' ? turn.name || '你' : turn.name}</span>
            <small>
              {turn.role === 'user'
                ? '你的行动'
                : isOpening
                  ? '序幕'
                  : actNumber !== null
                    ? `第 ${actNumber} 幕`
                    : '记录'}
              {idx === lastAssistantIndex &&
                s.continuityLedger?.stateAnchor.currentLocation &&
                !turn.name.includes(s.continuityLedger.stateAnchor.currentLocation) &&
                ` · ${s.continuityLedger.stateAnchor.currentLocation}`}
            </small>
            {isHidden && (
              <span className="st-hidden-ai-badge" data-testid="turn-hidden-badge">
                已对 AI 隐藏
              </span>
            )}
          </div>
          {ai && (
            <TurnThoughtCard
              {...contentProps}
              streaming={loading}
              suggest={suggest}
              setVar={setVar}
            />
          )}
          <StageText
            {...contentProps}
            streaming={loading}
            busy={busy}
            isLastAssistant={idx === lastAssistantIndex}
            inlineHtmlRenderEnabled={allowHtmlForTurn}
            allowExternalCdn={allowExternalCdn}
            currentDraft={currentDraft}
            extensionSettings={extensionSettings}
            virtualStorage={virtualStorage}
            onReplaceDraft={onReplaceDraft}
            onSendDirect={onSendDirect}
            onSaveExtensionSettings={onSaveExtensionSettings}
            codeBlockCollapseMode={codeBlockCollapseMode}
            allowStreamingHtmlRender={allowStreamingHtmlRender}
            dialogueStyle={dialogueStyle}
            hostBridge={hostBridge}
            onShootInlineTag={(tagPrompt, tagIndex) =>
              cinema({ kind: 'inline-tag', turnId: turn.id, tagIndex, tagPrompt })
            }
            suggest={suggest}
            setVar={setVar}
          />
          {showOpeningSwitcher && onSelectOpeningGreeting && (
            <GreetingSwitcher
              variant="stage"
              speaker={turn.name}
              options={turn.swipes.map((text, i) => ({
                index: i,
                title: i === 0 ? '默认开场白' : `备选开场白 ${i}`,
                text,
              }))}
              currentIndex={turn.swipeIndex}
              disabled={busy}
              onSelectIndex={onSelectOpeningGreeting}
            />
          )}
          {sceneShots && sceneShots.length > 0 && !loading && (
            <InlineShots
              reel={reel}
              disabled={busy}
              shots={sceneShots}
              store={cinemaStore}
              onTarget={cinema}
            />
          )}
          {showOpeningQuickStrip && (
            <div className="st-opening-quick-strip" data-testid="opening-quick-strip">
              <button
                type="button"
                className="st-opening-quick-btn"
                data-testid="btn-opening-quick-shot"
                onClick={() => {
                  tactile.select();
                  cinema({ kind: 'scene', turnId: turn.id });
                }}
              >
                <Icon name="cinema" size={14} />
                {isOpening ? '为序幕拍张场景图' : '为第一幕拍张场景图'}
              </button>
              {onSpeakTurn && (
                <button
                  type="button"
                  className="st-opening-quick-btn"
                  data-testid="btn-opening-quick-tts"
                  onClick={() => {
                    tactile.select();
                    onSpeakTurn(turn);
                  }}
                >
                  <Icon name="volume" size={14} />
                  {speakingTurnId === turn.id ? '停止朗读序幕' : '语音朗读序幕'}
                </button>
              )}
            </div>
          )}
          <div className="st-tail">
            {turn.swipes.length > 1 && !showOpeningSwitcher && (
              <div className="st-swipes">
                {([-1, 1] as const).map((d) => (
                  <button
                    key={d}
                    className="st-icon"
                    disabled={busy}
                    aria-label={d < 0 ? '上一候选' : '下一候选'}
                    onClick={() => onCommand(idx, d)}
                  >
                    <Icon name={d < 0 ? 'prev' : 'next'} size={15} />
                  </button>
                ))}
                <small>
                  {turn.swipeIndex + 1} / {turn.swipes.length}
                </small>
              </div>
            )}
            {turn.role === 'user' && idx === count - 1 && !busy && (
              <button
                className="st-text"
                data-testid="btn-resume-turn"
                onClick={() => onCommand(idx, 'resume')}
              >
                <Icon name="refresh" size={16} />
                从这里续写
              </button>
            )}
            {ai && (
              <>
                {onSpeakTurn && (
                  <button
                    className={
                      'st-icon' +
                      (speakingTurnId === turn.id || ttsLoadingTurnId === turn.id
                        ? ' is-tts-active'
                        : '')
                    }
                    disabled={busy || !turn.content}
                    title={
                      ttsLoadingTurnId === turn.id
                        ? '正在合成语音…'
                        : speakingTurnId === turn.id
                          ? '停止播报'
                          : '语音播报'
                    }
                    aria-label={
                      ttsLoadingTurnId === turn.id
                        ? '正在合成语音'
                        : speakingTurnId === turn.id
                          ? '停止播报'
                          : '语音播报'
                    }
                    data-testid="btn-turn-tts"
                    data-tts-state={
                      ttsLoadingTurnId === turn.id
                        ? 'loading'
                        : speakingTurnId === turn.id
                          ? 'playing'
                          : 'idle'
                    }
                    onClick={() => onSpeakTurn(turn)}
                  >
                    <Icon name="volume" size={17} />
                  </button>
                )}
                <button
                  className="st-icon"
                  disabled={busy}
                  title="重生成"
                  aria-label="重生成"
                  data-testid="btn-regenerate"
                  onClick={() => onCommand(idx, 'regenerate')}
                >
                  <Icon name="refresh" size={17} />
                </button>
                <button
                  className="st-icon"
                  disabled={busy || !turn.content}
                  title="导演生图"
                  aria-label="导演生图"
                  data-testid="btn-direct-shot"
                  onClick={() => cinema({ kind: 'scene', turnId: turn.id })}
                >
                  <Icon name="cinema" size={18} />
                </button>
              </>
            )}
            <button
              className="st-icon"
              title="更多"
              aria-label="更多"
              disabled={busy}
              data-testid="btn-turn-more"
              onClick={() => onCommand(idx, 'more')}
            >
              <Icon name="more" />
            </button>
          </div>
        </article>
      );
    },
    [
      s,
      card,
      regexScripts,
      globalVars,
      cinemaStore,
      shotsByTurn,
      count,
      lastAssistantIndex,
      busy,
      speakingTurnId,
      ttsLoadingTurnId,
      onSpeakTurn,
      onCommand,
      onSelectOpeningGreeting,
      cinema,
      suggest,
      setVar,
      inlineHtmlRenderEnabled,
      allowExternalCdn,
      currentDraft,
      extensionSettings,
      virtualStorage,
      onReplaceDraft,
      onSendDirect,
      onSaveExtensionSettings,
      ignoreHiddenFloors,
      renderDepth,
      minHtmlTurnIndex,
      codeBlockCollapseMode,
      allowStreamingHtmlRender,
      dialogueStyle,
      hostBridge,
    ],
  );
  const saved = useMemo(
    () => s.messages.map((turn, idx) => render(turn, idx)),
    [render, s.messages],
  );
  const hiddenCount =
    !expandedAllFloors && floorDisplayRange !== 'all' && saved.length > floorDisplayRange
      ? saved.length - floorDisplayRange
      : 0;
  const rows = hiddenCount > 0 ? saved.slice(hiddenCount) : saved.slice();
  if (pending) {
    const adjustedAt =
      position < 0 ? rows.length : Math.max(0, position - hiddenCount);
    rows[adjustedAt] = render(pending, position < 0 ? s.messages.length : position, true);
  }
  if (hiddenCount > 0) {
    return (
      <>
        <button
          type="button"
          className="st-floor-expand-btn"
          data-testid="btn-expand-hidden-floors"
          onClick={() => setExpandedAllFloors(true)}
        >
          已折叠更早的 {hiddenCount} 幕（当前显示最近 {floorDisplayRange} 幕）· 点击展开全部
        </button>
        {rows}
      </>
    );
  }
  return rows;
});
