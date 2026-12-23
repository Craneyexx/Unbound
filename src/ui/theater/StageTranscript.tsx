import { memo, useCallback, useMemo } from 'react';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { TavernRegexScript } from '@core/tavern/regexPipeline.js';
import {
  matchesCinemaShotForTurn,
  type CinemaGalleryStore,
  type CinemaShotRecord,
} from '@core/theater/cinemaDirector.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { InlineShots, type CinemaTarget } from './CinemaStudio.js';
import { Icon } from './StageUI.js';
import { displayReasoning, StageText } from './StageText.js';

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
  onCommand: (index: number, command: TurnCommand) => void;
  cinema: (target: CinemaTarget) => void;
  suggest: (value: string) => void;
  setVar: (key: string, value: string) => void;
}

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
  onCommand,
  cinema,
  suggest,
  setVar,
}: Props) {
  const pendingId = pending?.id;
  const position = useMemo(
    () => (pendingId ? s.messages.findIndex((turn) => turn.id === pendingId) : -1),
    [pendingId, s.messages],
  );
  const count = s.messages.length + (pending && position < 0 ? 1 : 0);
  const render = useCallback(
    (turn: ChatTurnMessage, idx: number, loading = false) => {
      const ai = turn.role === 'assistant';
      const reel = loading ? undefined : shotsByTurn.get(turn.id);
      const sceneShots = reel?.filter((shot) => matchesCinemaShotForTurn(shot, turn));
      const contentProps = { s, turn, depth: count - idx - 1, card, globalVars, regexScripts };
      const reasoning = turn.reasoning ? displayReasoning(contentProps) : '';
      return (
        <article
          key={s.id + ':' + turn.id}
          className={'ub-turn ub-turn-' + turn.role}
          data-testid="theater-turn"
          data-turn-index={idx}
        >
          <div className="st-byline">
            <span>{turn.name}</span>
            <small>第 {idx + 1} 幕</small>
          </div>
          {reasoning && (
            <details className="ub-reasoning-box">
              <summary>
                {loading && !turn.content.trim()
                  ? `思考中（${reasoning.length} 字）…`
                  : `思考过程（${reasoning.length} 字）`}
              </summary>
              <pre className="ub-reasoning-pre">{reasoning}</pre>
            </details>
          )}
          <StageText {...contentProps} streaming={loading} suggest={suggest} setVar={setVar} />
          {sceneShots && sceneShots.length > 0 && !loading && (
            <InlineShots
              reel={reel}
              disabled={busy}
              shots={sceneShots}
              store={cinemaStore}
              onTarget={cinema}
            />
          )}
          <div className="st-tail">
            {turn.swipes.length > 1 && (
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
      busy,
      onCommand,
      cinema,
      suggest,
      setVar,
    ],
  );
  const saved = useMemo(
    () => s.messages.map((turn, idx) => render(turn, idx)),
    [render, s.messages],
  );
  if (!pending) return saved;
  const rows = saved.slice();
  const at = position < 0 ? s.messages.length : position;
  rows[at] = render(pending, at, true);
  return rows;
});
