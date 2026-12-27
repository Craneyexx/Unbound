import { memo } from 'react';
import { SandboxedHtmlCard } from '@ui/sandbox/SandboxedHtmlCard.js';
import type {
  TavernHostRpcRequest,
  TavernHostRpcResponse,
} from '@core/tavern/tavernHostRuntime.js';
import {
  applyRegexPipeline,
  REGEX_PLACEMENT,
  type RegexPlacement,
} from '@core/tavern/regexPipeline.js';
import { extractTurnChoiceBlock } from '@core/theater/choiceBlockParser.js';
import {
  extractTurnSegments,
  splitProseDetailsBlocks,
} from '@core/theater/frontendCardDetector.js';
import { shieldImageTags, splitImageTags } from '@core/theater/imageTagParser.js';
import {
  extractThoughtAndProse,
  parseProseInlineSpans,
  type ProseInlineSpan,
} from '@core/theater/thoughtPanelParser.js';
import {
  matchVisualSheetsInPrompt,
  projectSessionVisualSheets,
} from '@core/theater/visualConsistency.js';
import {
  analyzeProseParagraphChunks,
  computeSpeakerAccentSlot,
  extractUniqueParagraphSubject,
  isMultiLineListParagraph,
  isSceneTransitionParagraph,
  parseStructuredDetailsBody,
  type KnownSpeakerRef,
  type QuoteRange,
  type StructuredProseBlock,
} from '@core/theater/proseChunker.js';
import { matchAiSpeakerForQuote } from '@core/theater/speakerAttribution.js';
import type { StoryDialogueStyle } from '@core/theater/storyVisualTheme.js';
import { expandTavernMacros, type MacroContext } from '@core/tavern/macros.js';
import type { TavernCharacterCard } from '@core/tavern/characterCard.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { tactile } from '@ui/feedback/tactileFeedback.js';
import type { TheaterViewProps } from './TheaterView.js';
import { Icon } from './StageUI.js';

const dialogue = /(“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*")/g;
type DisplayProps = {
  turn: ChatTurnMessage;
  s: TheaterSession;
  card?: TavernCharacterCard;
  depth: number;
  regexScripts: TheaterViewProps['regexScripts'];
  globalVars: Record<string, string>;
};

export function createDisplayMacroExpander(
  props: Pick<DisplayProps, 's' | 'card' | 'globalVars'>,
): (token: string) => string {
  let context: MacroContext | undefined;
  return (token: string) => {
    context ??= {
      charName: props.card?.name || props.s.characterName,
      userName: props.s.userName,
      persona: props.s.persona,
      scenario: props.card?.scenario,
      lastMessage: props.s.messages[props.s.messages.length - 1]?.content,
      localVars: { ...props.s.localVars },
      globalVars: { ...props.globalVars },
    };
    return expandTavernMacros(token, context);
  };
}

function displayPart(
  props: DisplayProps,
  text: string,
  placement: RegexPlacement,
) {
  const { depth, regexScripts } = props;
  if (!text || !regexScripts.length) return text;
  const expandMacros = createDisplayMacroExpander(props);
  return shieldImageTags(text, (safeInput) =>
    applyRegexPipeline(safeInput, regexScripts, {
      placement,
      mode: 'display',
      depth,
      expandMacros,
    }),
  );
}

export function displayTurn(props: DisplayProps & { streaming?: boolean }) {
  const { turn, streaming = false } = props;
  if (turn.role === 'system') return turn.content;
  const baseText =
    turn.role === 'assistant'
      ? extractThoughtAndProse(turn.content, { allowUnclosed: streaming }).prose
      : turn.content;
  const target = turn.role === 'user' ? REGEX_PLACEMENT.USER_INPUT : REGEX_PLACEMENT.AI_OUTPUT;
  return displayPart(props, baseText, target);
}

export function displayReasoning(props: DisplayProps) {
  return displayPart(props, props.turn.reasoning ?? '', REGEX_PLACEMENT.REASONING);
}

function renderPlainWithDialogue(text: string, highlightDialogue: boolean, keyPrefix: string) {
  if (!highlightDialogue) return text;
  return text.split(dialogue).map((piece, k) =>
    k % 2 ? (
      <span className="st-dialogue" key={`${keyPrefix}_d_${k}`}>
        {piece}
      </span>
    ) : (
      piece
    ),
  );
}

function renderTextWithSpokenRanges(
  text: string,
  spokenRanges: QuoteRange[],
  highlightDialogue: boolean,
  actionClassName: string | undefined,
  keyPrefix: string,
) {
  if (!spokenRanges.length) {
    return actionClassName ? <span className={actionClassName}>{text}</span> : text;
  }
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  spokenRanges.forEach((range, idx) => {
    if (range.start > cursor) {
      const gap = text.slice(cursor, range.start);
      nodes.push(
        actionClassName ? (
          <span className={actionClassName} key={`${keyPrefix}_a_${idx}`}>
            {gap}
          </span>
        ) : (
          gap
        ),
      );
    }
    const quoteText = text.slice(range.start, range.end);
    nodes.push(
      highlightDialogue ? (
        <span className="st-dialogue" key={`${keyPrefix}_d_${idx}`}>
          {quoteText}
        </span>
      ) : (
        quoteText
      ),
    );
    cursor = range.end;
  });
  if (cursor < text.length) {
    const tail = text.slice(cursor);
    nodes.push(
      actionClassName ? (
        <span className={actionClassName} key={`${keyPrefix}_a_tail`}>
          {tail}
        </span>
      ) : (
        tail
      ),
    );
  }
  return nodes;
}

function renderProseInlineParagraph(
  paragraph: string,
  highlightDialogue: boolean,
  isAssistant: boolean,
  keyPrefix: string,
  spokenRanges?: QuoteRange[],
  actionClassName?: string,
) {
  if (!isAssistant) return paragraph;
  if (spokenRanges && !/\*[^*]+\*/.test(paragraph) && !/</.test(paragraph)) {
    return renderTextWithSpokenRanges(
      paragraph,
      spokenRanges,
      highlightDialogue,
      actionClassName,
      keyPrefix,
    );
  }
  const spans: ProseInlineSpan[] = parseProseInlineSpans(paragraph);
  if (spans.length === 1 && spans[0].kind === 'plain') {
    if (spokenRanges) {
      return renderTextWithSpokenRanges(
        spans[0].text,
        spokenRanges,
        highlightDialogue,
        actionClassName,
        keyPrefix,
      );
    }
    return renderPlainWithDialogue(spans[0].text, highlightDialogue, keyPrefix);
  }
  return spans.map((span, idx) => {
    const k = `${keyPrefix}_${idx}`;
    switch (span.kind) {
      case 'innerThought':
        return (
          <em className="st-inner-thought" data-testid="inline-inner-thought" key={k}>
            {span.text}
          </em>
        );
      case 'italic':
        return <em key={k}>{span.text}</em>;
      case 'bold':
        return <strong key={k}>{span.text}</strong>;
      case 'boldItalic':
        return (
          <strong key={k}>
            <em>{span.text}</em>
          </strong>
        );
      default:
        return (
          <span key={k}>
            {renderPlainWithDialogue(span.text, highlightDialogue, k)}
          </span>
        );
    }
  });
}
export const StageText = memo(function StageText(
  props: DisplayProps & {
    suggest: (s: string) => void;
    setVar: (k: string, v: string) => void;
    onShootInlineTag?: (tagPrompt: string, tagIndex: number) => void;
    streaming: boolean;
    busy?: boolean;
    isLastAssistant?: boolean;
    inlineHtmlRenderEnabled?: boolean;
    allowExternalCdn?: boolean;
    currentDraft?: string;
    extensionSettings?: Record<string, unknown>;
    virtualStorage?: Record<string, string>;
    onReplaceDraft?: (text: string) => void;
    onSendDirect?: (text: string) => void;
    onSaveExtensionSettings?: (next: Record<string, unknown>) => void;
    codeBlockCollapseMode?: 'all' | 'frontend_only' | 'none';
    allowStreamingHtmlRender?: boolean;
    dialogueStyle?: StoryDialogueStyle;
    hostBridge?: (req: TavernHostRpcRequest) => Promise<TavernHostRpcResponse>;
  },
) {
  const {
    turn,
    s,
    card,
    streaming,
    busy,
    isLastAssistant,
    inlineHtmlRenderEnabled = true,
    allowExternalCdn = true,
    currentDraft = '',
    extensionSettings,
    virtualStorage,
    onReplaceDraft,
    onSendDirect,
    onSaveExtensionSettings,
    codeBlockCollapseMode = 'frontend_only',
    allowStreamingHtmlRender = false,
    dialogueStyle = 'script',
    hostBridge,
    suggest,
    setVar,
    onShootInlineTag,
  } = props;
  const knownSpeakers: KnownSpeakerRef[] = [];
  if (Array.isArray(s.castDossiers)) {
    for (const c of s.castDossiers) {
      if (c.name && c.name.trim()) {
        knownSpeakers.push({ name: c.name.trim(), id: c.id, aliases: c.aliases });
      }
    }
  }
  const fallbackChar = (card?.name || s.characterName || '').trim();
  if (
    fallbackChar &&
    fallbackChar.length <= 6 &&
    !/叙事|旁白|助手|系统|默认|剧场|主持人|GM/.test(fallbackChar) &&
    !knownSpeakers.some((sp) => sp.name === fallbackChar)
  ) {
    knownSpeakers.push({ name: fallbackChar });
  }
  const useScriptBlocks =
    turn.role === 'assistant' && s.dialogueLayering !== false && dialogueStyle === 'script';
  const processed = displayTurn({ ...props, streaming });
  if (!processed.trim()) {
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
  const parsedChoices =
    !streaming && turn.role === 'assistant'
      ? extractTurnChoiceBlock(processed, {
          allowTrailingNumbered: Boolean(isLastAssistant),
          userName: s.userName,
          characterName: card?.name || s.characterName,
        })
      : { prose: processed, choices: [], tips: null, sourceKind: 'none' as const };
  const segments = extractTurnSegments(parsedChoices.prose);
  const visualSheets =
    turn.role === 'assistant' && !s.pureTavernMode
      ? projectSessionVisualSheets({
          userName: s.userName,
          protagonistProfile: s.protagonistProfile,
          castDossiers: s.castDossiers,
          storedSheets: s.visualSheets,
        })
      : [];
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
          if (!inlineHtmlRenderEnabled) {
            if (codeBlockCollapseMode === 'none') {
              return (
                <pre
                  key={i}
                  className="wk-rx-step"
                  data-testid="html-card-raw"
                  style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}
                >
                  {seg.html}
                </pre>
              );
            }
            return (
              <details key={i} className="wk-rx-step" data-testid="html-card-collapsed">
                <summary>{seg.label || '前端卡片'}（已关闭内联渲染，点击查看源码）</summary>
                <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{seg.html}</pre>
              </details>
            );
          }
          return streaming && !allowStreamingHtmlRender ? (
            <small key={i} className="st-card-loading">
              正在载入前端视图…
            </small>
          ) : (
            <SandboxedHtmlCard
              key={turn.swipeIndex + ':' + i}
              html={seg.html}
              label={seg.label}
              sessionVars={s.localVars}
              charName={card?.name || s.characterName}
              userName={s.userName}
              currentDraft={currentDraft}
              allowExternalCdn={allowExternalCdn}
              extensionSettings={extensionSettings}
              initialLocalStorage={virtualStorage}
              onSuggestDraft={suggest}
              onReplaceDraft={onReplaceDraft}
              onSendDirect={onSendDirect}
              onSaveExtensionSettings={onSaveExtensionSettings}
              onSetSessionVar={setVar}
              hostBridge={hostBridge}
            />
          );
        }
        const subParts =
          turn.role === 'assistant'
            ? splitImageTags(seg.text, { hideDangling: streaming })
            : [{ kind: 'text' as const, text: seg.text }];
        let lastSubTextIdx = -1;
        for (let idx = subParts.length - 1; idx >= 0; idx -= 1) {
          const item = subParts[idx];
          if (item.kind === 'text' && item.text.trim()) {
            lastSubTextIdx = idx;
            break;
          }
        }
        return (
          <div key={i}>
            {subParts.map((part, subIdx) => {
              if (part.kind === 'image-tag') {
                const matchedAnchors = matchVisualSheetsInPrompt(part.prompt, visualSheets);
                return (
                  <aside
                    key={`img_${part.tagIndex}_${subIdx}`}
                    className="ub-img-tag-card"
                    data-testid="inline-img-tag-card"
                    data-tag-index={part.tagIndex}
                    aria-label="正文分镜生图指令"
                  >
                    <div className="ub-img-tag-head">
                      <span className="ub-img-tag-label">
                        <Icon name="cinema" size={14} />
                        分镜指令 #{part.tagIndex + 1}
                      </span>
                      {onShootInlineTag && !streaming && (
                        <button
                          type="button"
                          className="ub-btn ub-btn-primary ub-btn-pill"
                          data-testid="btn-shoot-inline-img-tag"
                          disabled={busy}
                          onClick={() => {
                            tactile.tap();
                            onShootInlineTag(part.prompt, part.tagIndex);
                          }}
                        >
                          导演开拍
                        </button>
                      )}
                    </div>
                    <p className="ub-img-tag-prompt">{part.prompt}</p>
                    {matchedAnchors.length > 0 && (
                      <div className="ub-img-tag-foot">
                        <div className="ub-img-tag-anchors">
                          {matchedAnchors.map((sheet) => (
                            <span key={sheet.id} className="ub-7c-pill">
                              防换脸锁定：{sheet.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </aside>
                );
              }
              const detailParts = splitProseDetailsBlocks(part.text);
              let lastTextPieceIdx = -1;
              for (let dIdx = detailParts.length - 1; dIdx >= 0; dIdx -= 1) {
                const candidate = detailParts[dIdx];
                if (candidate.kind === 'text' && candidate.text.trim()) {
                  lastTextPieceIdx = dIdx;
                  break;
                }
              }
              return (
                <div key={`txt_${subIdx}`}>
                  {detailParts.map((piece, dIdx) => {
                    if (piece.kind === 'details') {
                      const structuredBlocks: StructuredProseBlock[] = parseStructuredDetailsBody(
                        piece.body,
                      );
                      return (
                        <details
                          key={`det_${subIdx}_${dIdx}`}
                          className="st-prose-details"
                          data-testid="prose-details-block"
                          open={piece.defaultOpen || undefined}
                        >
                          <summary className="st-prose-details-summary">
                            {piece.summary}
                          </summary>
                          <div className="st-prose-details-body">
                            {structuredBlocks.map((block, k) => {
                              const blockKey = `det_${i}_${subIdx}_${dIdx}_${k}`;
                              if (block.kind === 'bullet-list' || block.kind === 'ordered-list') {
                                const ListTag = block.kind === 'ordered-list' ? 'ol' : 'ul';
                                return (
                                  <ListTag
                                    key={k}
                                    className={
                                      'st-prose-details-list' +
                                      (block.kind === 'ordered-list' ? ' is-ordered' : '')
                                    }
                                    data-testid="prose-details-list"
                                  >
                                    {block.items.map((item, idx) => (
                                      <li key={idx} className="st-prose-details-item">
                                        {item.lead && (
                                          <strong className="st-prose-details-lead">
                                            {item.lead}：
                                          </strong>
                                        )}
                                        {renderProseInlineParagraph(
                                          item.text,
                                          s.dialogueLayering !== false,
                                          turn.role === 'assistant',
                                          `${blockKey}_${idx}`,
                                        )}
                                      </li>
                                    ))}
                                  </ListTag>
                                );
                              }
                              if (block.kind === 'heading') {
                                return (
                                  <h4 key={k} className="st-prose-details-heading">
                                    {block.text}
                                  </h4>
                                );
                              }
                              return (
                                <p key={k}>
                                  {renderProseInlineParagraph(
                                    block.text,
                                    s.dialogueLayering !== false,
                                    turn.role === 'assistant',
                                    blockKey,
                                  )}
                                </p>
                              );
                            })}
                          </div>
                        </details>
                      );
                    }
                    const paragraphs = piece.text
                      .replace(/<br\s*\/?>/gi, '\n')
                      .split(/\n{2,}/)
                      .filter((p) => p.trim());
                    if (paragraphs.length === 0) return null;
                    const showInkCursorInSeg =
                      streaming &&
                      i === lastTextSegmentIndex &&
                      subIdx === lastSubTextIdx &&
                      dIdx === lastTextPieceIdx;
                    let prevParagraphSubject: { name: string; id?: string } | null = null;
                    return (
                      <div
                        key={`txt_${subIdx}_${dIdx}`}
                        className={'ub-prose' + (streaming ? ' is-streaming-ink' : '')}
                        data-streaming={streaming ? 'true' : undefined}
                      >
                        {paragraphs.map((p, j) => {
                          const isFencedCode = /^```[\s\S]*```$/.test(p.trim());
                          if (isFencedCode && codeBlockCollapseMode === 'all') {
                            prevParagraphSubject = null;
                            const lang = p.trim().match(/^```([a-zA-Z0-9_-]*)/)?.[1] || 'code';
                            return (
                              <details
                                key={j}
                                className="wk-rx-step"
                                data-testid="fenced-code-collapsed"
                              >
                                <summary>代码块（{lang}，点击展开）</summary>
                                <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
                                  {p.trim()}
                                </pre>
                              </details>
                            );
                          }
                          if (!isFencedCode && isMultiLineListParagraph(p)) {
                            prevParagraphSubject = null;
                            const listBlocks = parseStructuredDetailsBody(p);
                            return listBlocks.map((block, bIdx) => {
                              const bKey = `${j}_l_${bIdx}`;
                              if (block.kind === 'bullet-list' || block.kind === 'ordered-list') {
                                const ListTag = block.kind === 'ordered-list' ? 'ol' : 'ul';
                                return (
                                  <ListTag
                                    key={bKey}
                                    className={
                                      'st-prose-list' +
                                      (block.kind === 'ordered-list' ? ' is-ordered' : '')
                                    }
                                    data-testid="prose-structured-list"
                                  >
                                    {block.items.map((item, idx) => (
                                      <li key={idx} className="st-prose-list-item">
                                        {item.lead && (
                                          <strong className="st-prose-details-lead">
                                            {item.lead}：
                                          </strong>
                                        )}
                                        {renderProseInlineParagraph(
                                          item.text,
                                          s.dialogueLayering !== false && dialogueStyle !== 'plain',
                                          turn.role === 'assistant',
                                          `pl_${i}_${subIdx}_${dIdx}_${bKey}_${idx}`,
                                        )}
                                      </li>
                                    ))}
                                  </ListTag>
                                );
                              }
                              return (
                                <p key={bKey} className="st-p-narrative">
                                  {renderProseInlineParagraph(
                                    block.text,
                                    s.dialogueLayering !== false && dialogueStyle !== 'plain',
                                    turn.role === 'assistant',
                                    `plp_${i}_${subIdx}_${dIdx}_${bKey}`,
                                  )}
                                </p>
                              );
                            });
                          }
                          if (isSceneTransitionParagraph(p)) {
                            prevParagraphSubject = null;
                          }
                          const chunks = analyzeProseParagraphChunks(
                            p,
                            knownSpeakers,
                            prevParagraphSubject,
                          );
                          const isFinalPara = showInkCursorInSeg && j === paragraphs.length - 1;
                          return chunks.map((analyzed, cIdx) => {
                            const chunkKey = `${j}_${cIdx}`;
                            const isLastChunk = isFinalPara && cIdx === chunks.length - 1;
                            if (analyzed.kind === 'scene-divider' && !isFencedCode) {
                              prevParagraphSubject = null;
                              return (
                                <hr
                                  key={chunkKey}
                                  className="st-scene-divider"
                                  data-testid="prose-scene-divider"
                                  aria-hidden="true"
                                />
                              );
                            }
                            if (analyzed.kind === 'list-or-heading') {
                              prevParagraphSubject = null;
                            } else if (analyzed.kind === 'speech') {
                              if (analyzed.speakerName) {
                                prevParagraphSubject = {
                                  name: analyzed.speakerName,
                                  id: analyzed.castId,
                                };
                              }
                            } else if ('text' in analyzed) {
                              const unique = extractUniqueParagraphSubject(
                                analyzed.text,
                                knownSpeakers,
                              );
                              if (unique) prevParagraphSubject = unique;
                            }
                            if (useScriptBlocks && analyzed.kind === 'speech') {
                              const aiSpeaker = matchAiSpeakerForQuote(
                                analyzed.text,
                                turn.dialogueSpeakers,
                              );
                              const effectiveSpeaker = aiSpeaker || analyzed.speakerName;
                              const effectiveAccent = aiSpeaker
                                ? computeSpeakerAccentSlot(aiSpeaker)
                                : analyzed.accentSlot;
                              return (
                                <div
                                  key={chunkKey}
                                  className={
                                    'st-speech-block' + (isLastChunk ? ' st-ink-fresh' : '')
                                  }
                                  data-testid="prose-speech-block"
                                  data-speaker={effectiveSpeaker || undefined}
                                  data-speaker-source={aiSpeaker ? 'ai' : effectiveSpeaker ? 'local' : undefined}
                                  data-speaker-accent={effectiveAccent}
                                >
                                  {effectiveSpeaker && (
                                    <div className="st-speech-head">
                                      <span className="st-speech-seal">
                                        {effectiveSpeaker.slice(0, 1)}
                                      </span>
                                      <span className="st-speech-name">
                                        {effectiveSpeaker}
                                      </span>
                                    </div>
                                  )}
                                  <p className="st-speech-body">
                                    {renderProseInlineParagraph(
                                      analyzed.text,
                                      true,
                                      true,
                                      `sp_${i}_${subIdx}_${dIdx}_${chunkKey}`,
                                      analyzed.spokenRanges,
                                      'st-speech-action',
                                    )}
                                    {isLastChunk && (
                                      <span
                                        className="st-ink-cursor"
                                        data-testid="streaming-ink-cursor"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </p>
                                </div>
                              );
                            }
                            const chunkText = 'text' in analyzed ? analyzed.text : p;
                            const semanticClass =
                              analyzed.kind === 'speech'
                                ? 'st-p-dialogue-lead'
                                : analyzed.kind === 'short-beat'
                                  ? 'st-p-short-beat'
                                  : analyzed.kind === 'list-or-heading'
                                    ? 'st-p-list'
                                    : 'st-p-narrative';
                            return (
                              <p
                                key={chunkKey}
                                className={
                                  semanticClass + (isLastChunk ? ' st-ink-fresh' : '')
                                }
                              >
                                {renderProseInlineParagraph(
                                  chunkText,
                                  s.dialogueLayering !== false && dialogueStyle !== 'plain',
                                  turn.role === 'assistant',
                                  `p_${i}_${subIdx}_${dIdx}_${chunkKey}`,
                                  'spokenRanges' in analyzed ? analyzed.spokenRanges : [],
                                )}
                                {isLastChunk && (
                                  <span
                                    className="st-ink-cursor"
                                    data-testid="streaming-ink-cursor"
                                    aria-hidden="true"
                                  />
                                )}
                              </p>
                            );
                          });
                        })}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        );
      })}
      {parsedChoices.choices.length > 0 && (
        <div
          className="ub-turn-choices"
          data-testid="turn-choice-bubbles"
          data-choice-source={parsedChoices.sourceKind}
          role="group"
          aria-label="正文互动选项"
        >
          {parsedChoices.tips && (
            <span className="ub-turn-choices-tip">
              <Icon name="spark" size={13} />
              {parsedChoices.tips}
            </span>
          )}
          <div className="ub-turn-choices-list">
            {parsedChoices.choices.map((choice) => (
              <button
                key={choice}
                type="button"
                className="ub-turn-choice-bubble"
                data-testid="turn-choice-bubble"
                onClick={() => {
                  tactile.select();
                  suggest(choice);
                }}
              >
                {choice}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
});
