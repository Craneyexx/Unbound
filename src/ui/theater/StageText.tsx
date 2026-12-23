import { memo } from 'react';
import { SandboxedHtmlCard } from '@ui/sandbox/SandboxedHtmlCard.js';
import {
  applyRegexPipeline,
  REGEX_PLACEMENT,
  type RegexPlacement,
} from '@core/tavern/regexPipeline.js';
import { extractTurnSegments } from '@core/theater/frontendCardDetector.js';
import { expandTavernMacros, type MacroContext } from '@core/tavern/macros.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import type { TheaterViewProps } from './TheaterView.js';

const dialogue = /(“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*")/g;
type DisplayProps = {
  turn: ChatTurnMessage;
  s: TheaterSession;
  card?: TavernCharacterCard;
  depth: number;
  regexScripts: TheaterViewProps['regexScripts'];
  globalVars: Record<string, string>;
};
function displayPart(
  { s, card, depth, regexScripts, globalVars }: DisplayProps,
  text: string,
  placement: RegexPlacement,
) {
  if (!text || !regexScripts.length) return text;
  let context: MacroContext | undefined;
  return applyRegexPipeline(text, regexScripts, {
    placement,
    mode: 'display',
    depth,
    expandMacros: (token) => {
      // Display macros may only touch this derived copy. They must not rewrite
      // session variables when an old turn is rendered again or read aloud.
      context ??= {
        charName: card?.name || s.characterName,
        userName: s.userName,
        persona: s.persona,
        scenario: card?.scenario,
        lastMessage: s.messages[s.messages.length - 1]?.content,
        localVars: { ...s.localVars },
        globalVars: { ...globalVars },
      };
      return expandTavernMacros(token, context);
    },
  });
}

export function displayTurn(props: DisplayProps) {
  const { turn } = props;
  if (turn.role === 'system') return turn.content;
  const target = turn.role === 'user' ? REGEX_PLACEMENT.USER_INPUT : REGEX_PLACEMENT.AI_OUTPUT;
  return displayPart(props, turn.content, target);
}

export function displayReasoning(props: DisplayProps) {
  return displayPart(props, props.turn.reasoning ?? '', REGEX_PLACEMENT.REASONING);
}
export const StageText = memo(function StageText(
  props: DisplayProps & {
    suggest: (s: string) => void;
    setVar: (k: string, v: string) => void;
    streaming: boolean;
  },
) {
  const { turn, s, streaming, suggest, setVar } = props;
  const processed = displayTurn(props);
  if (!turn.content) {
    return (
      <p className={streaming ? 'ub-muted st-streaming-wait' : 'ub-muted'}>
        {streaming ? (
          <>
            正在落笔
            <span className="st-ink-cursor" data-testid="streaming-ink-cursor" aria-hidden="true" />
          </>
        ) : (
          '（空幕）'
        )}
      </p>
    );
  }
  const segments = extractTurnSegments(processed);
  let lastTextSegmentIndex = -1;
  for (let idx = segments.length - 1; idx >= 0; idx -= 1) {
    if (segments[idx].kind !== 'html-card') {
      lastTextSegmentIndex = idx;
      break;
    }
  }
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === 'html-card') {
          return streaming ? (
            <small key={i} className="st-card-loading">
              正在载入前端视图…
            </small>
          ) : (
            <SandboxedHtmlCard
              key={turn.swipeIndex + ':' + i}
              html={seg.html}
              label={seg.label}
              sessionVars={s.localVars}
              onSuggestDraft={suggest}
              onSetSessionVar={setVar}
            />
          );
        }
        const paragraphs = seg.text.split(/\n{2,}/).filter((p) => p.trim());
        const showInkCursorInSeg = streaming && i === lastTextSegmentIndex;
        return (
          <div
            key={i}
            className={'ub-prose' + (streaming ? ' is-streaming-ink' : '')}
            data-streaming={streaming ? 'true' : undefined}
          >
            {paragraphs.map((p, j) => {
              const isLastParagraph = showInkCursorInSeg && j === paragraphs.length - 1;
              return (
                <p key={j} className={isLastParagraph ? 'st-ink-fresh' : undefined}>
                  {s.dialogueLayering === false || turn.role !== 'assistant'
                    ? p
                    : p.split(dialogue).map((part, k) =>
                        k % 2 ? (
                          <span className="st-dialogue" key={k}>
                            {part}
                          </span>
                        ) : (
                          part
                        ),
                      )}
                  {isLastParagraph && (
                    <span
                      className="st-ink-cursor"
                      data-testid="streaming-ink-cursor"
                      aria-hidden="true"
                    />
                  )}
                </p>
              );
            })}
          </div>
        );
      })}
    </>
  );
});
