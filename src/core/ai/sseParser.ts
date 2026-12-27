/**
 * Zero-cap streaming Server-Sent Events (SSE) parser and provider delta extractors.
 * Handles arbitrary chunk boundaries, CRLF / LF / CR endings, multi-line data fields,
 * and both OpenAI-compatible and Gemini SSE payloads without artificial length limits.
 */

export interface SseEvent {
  event: string;
  data: string;
  id?: string;
  retry?: number;
}

export interface SseParser {
  feed(chunk: string): SseEvent[];
  flush(): SseEvent[];
}

export function createSseParser(): SseParser {
  let buffer = '';
  let eventName = 'message';
  let dataLines: string[] = [];
  let eventId: string | undefined;
  let retryMs: number | undefined;
  let hasField = false;

  function emitCurrent(out: SseEvent[]): void {
    if (!hasField && dataLines.length === 0) {
      eventName = 'message';
      eventId = undefined;
      retryMs = undefined;
      return;
    }
    out.push({
      event: eventName || 'message',
      data: dataLines.join('\n'),
      ...(eventId !== undefined ? { id: eventId } : {}),
      ...(retryMs !== undefined ? { retry: retryMs } : {}),
    });
    eventName = 'message';
    dataLines = [];
    eventId = undefined;
    retryMs = undefined;
    hasField = false;
  }

  function processLine(line: string, out: SseEvent[]): void {
    if (line === '') {
      emitCurrent(out);
      return;
    }
    if (line.startsWith(':')) {
      return; // SSE comment / keep-alive heartbeat
    }

    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    hasField = true;
    switch (field) {
      case 'event':
        eventName = value;
        break;
      case 'data':
        dataLines.push(value);
        break;
      case 'id':
        if (!value.includes('\0')) {
          eventId = value;
        }
        break;
      case 'retry':
        if (/^\d+$/.test(value)) {
          retryMs = Number(value);
        }
        break;
      default:
        // Ignore unknown SSE fields per WHATWG spec
        break;
    }
  }

  return {
    feed(chunk: string): SseEvent[] {
      const out: SseEvent[] = [];
      if (!chunk) return out;
      buffer += chunk;

      // Normalize \r\n and standalone \r without losing trailing \r across chunks
      let start = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const ch = buffer[i];
        if (ch === '\n') {
          const line = buffer.slice(start, i);
          processLine(line, out);
          start = i + 1;
        } else if (ch === '\r') {
          if (i + 1 === buffer.length) {
            // Wait for next chunk in case this is a split \r\n
            break;
          }
          const line = buffer.slice(start, i);
          processLine(line, out);
          if (buffer[i + 1] === '\n') {
            i += 1;
          }
          start = i + 1;
        }
      }

      buffer = buffer.slice(start);
      return out;
    },

    flush(): SseEvent[] {
      const out: SseEvent[] = [];
      if (buffer.length > 0) {
        const trailing = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
        processLine(trailing, out);
        buffer = '';
      }
      emitCurrent(out);
      return out;
    },
  };
}

export interface StreamTextDelta {
  content: string;
  reasoning: string;
  toolCallArgDelta?: string;
  done: boolean;
  finishReason?: string;
  blockReason?: string;
}

const REASONING_TOOL_KEYS = new Set([
  'think_nya',
  'thought',
  'thinking',
  'reasoning',
  'plan',
  'internal_monologue',
]);
const PROSE_TOOL_KEYS = new Set([
  'game_content',
  'content',
  'reply',
  'response',
  'text',
  'message',
  'output',
]);

export interface ToolCallArgumentExtractor {
  feed(chunk: string): { content: string; reasoning: string };
  flush(): { content: string; reasoning: string };
}

/**
 * Incrementally parses streamed JSON arguments from OpenAI `delta.tool_calls[].function.arguments`
 * character-by-character so presets using structured output tools (e.g. `soliumbra_reply`) stream
 * live reasoning and prose tokens without buffering until `[DONE]`.
 */
export function createToolCallArgumentExtractor(): ToolCallArgumentExtractor {
  type State = 'top' | 'key' | 'afterKey' | 'valueStart' | 'stringValue' | 'skipValue';
  let state: State = 'top';
  let currentKey = '';
  let keyBuf = '';
  let escaped = false;
  let unicodeNeed = 0;
  let unicodeBuf = '';
  let skipDepth = 0;
  let skipInString = false;
  let skipEscaped = false;
  let emittedProse = false;
  let unknownBuf = '';
  const unknownValues = new Map<string, string>();

  function emitDecoded(targetKey: string, text: string, out: { content: string; reasoning: string }) {
    if (!text) return;
    const norm = targetKey.trim().toLowerCase();
    if (REASONING_TOOL_KEYS.has(norm)) {
      out.reasoning += text;
    } else if (PROSE_TOOL_KEYS.has(norm)) {
      emittedProse = true;
      out.content += text;
    } else if (norm) {
      unknownBuf += text;
    }
  }

  function decodeEscape(ch: string): string | null {
    switch (ch) {
      case '"':
        return '"';
      case '\\':
        return '\\';
      case '/':
        return '/';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      default:
        return ch;
    }
  }

  return {
    feed(chunk: string): { content: string; reasoning: string } {
      const out = { content: '', reasoning: '' };
      if (!chunk) return out;
      for (let i = 0; i < chunk.length; i += 1) {
        const ch = chunk[i];
        if (state === 'top') {
          if (ch === '"') {
            state = 'key';
            keyBuf = '';
            escaped = false;
            unicodeNeed = 0;
          }
          continue;
        }
        if (state === 'key') {
          if (unicodeNeed > 0) {
            unicodeBuf += ch;
            unicodeNeed -= 1;
            if (unicodeNeed === 0) {
              const code = Number.parseInt(unicodeBuf, 16);
              if (Number.isFinite(code)) keyBuf += String.fromCharCode(code);
              unicodeBuf = '';
            }
            continue;
          }
          if (escaped) {
            escaped = false;
            if (ch === 'u') {
              unicodeNeed = 4;
              unicodeBuf = '';
            } else {
              keyBuf += decodeEscape(ch) ?? ch;
            }
            continue;
          }
          if (ch === '\\') {
            escaped = true;
            continue;
          }
          if (ch === '"') {
            currentKey = keyBuf;
            state = 'afterKey';
            continue;
          }
          keyBuf += ch;
          continue;
        }
        if (state === 'afterKey') {
          if (ch === ':') {
            state = 'valueStart';
          }
          continue;
        }
        if (state === 'valueStart') {
          if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') continue;
          if (ch === '"') {
            state = 'stringValue';
            escaped = false;
            unicodeNeed = 0;
            unknownBuf = '';
            continue;
          }
          state = 'skipValue';
          skipDepth = ch === '{' || ch === '[' ? 1 : 0;
          skipInString = false;
          skipEscaped = false;
          if (skipDepth === 0 && (ch === ',' || ch === '}')) {
            state = 'top';
          }
          continue;
        }
        if (state === 'stringValue') {
          if (unicodeNeed > 0) {
            unicodeBuf += ch;
            unicodeNeed -= 1;
            if (unicodeNeed === 0) {
              const code = Number.parseInt(unicodeBuf, 16);
              if (Number.isFinite(code)) emitDecoded(currentKey, String.fromCharCode(code), out);
              unicodeBuf = '';
            }
            continue;
          }
          if (escaped) {
            escaped = false;
            if (ch === 'u') {
              unicodeNeed = 4;
              unicodeBuf = '';
            } else {
              emitDecoded(currentKey, decodeEscape(ch) ?? ch, out);
            }
            continue;
          }
          if (ch === '\\') {
            escaped = true;
            continue;
          }
          if (ch === '"') {
            const norm = currentKey.trim().toLowerCase();
            if (norm && !REASONING_TOOL_KEYS.has(norm) && !PROSE_TOOL_KEYS.has(norm) && unknownBuf) {
              unknownValues.set(norm, (unknownValues.get(norm) ?? '') + unknownBuf);
            }
            unknownBuf = '';
            state = 'top';
            continue;
          }
          emitDecoded(currentKey, ch, out);
          continue;
        }
        if (state === 'skipValue') {
          if (skipInString) {
            if (skipEscaped) {
              skipEscaped = false;
            } else if (ch === '\\') {
              skipEscaped = true;
            } else if (ch === '"') {
              skipInString = false;
            }
            continue;
          }
          if (ch === '"') {
            skipInString = true;
            continue;
          }
          if (ch === '{' || ch === '[') {
            skipDepth += 1;
            continue;
          }
          if (ch === '}' || ch === ']') {
            if (skipDepth > 0) {
              skipDepth -= 1;
              if (skipDepth === 0) state = 'top';
            } else if (ch === '}') {
              state = 'top';
            }
            continue;
          }
          if (skipDepth === 0 && ch === ',') {
            state = 'top';
          }
        }
      }
      return out;
    },
    flush(): { content: string; reasoning: string } {
      if (emittedProse) return { content: '', reasoning: '' };
      if (unknownBuf) {
        const norm = currentKey.trim().toLowerCase();
        if (norm && !REASONING_TOOL_KEYS.has(norm) && !PROSE_TOOL_KEYS.has(norm)) {
          unknownValues.set(norm, (unknownValues.get(norm) ?? '') + unknownBuf);
        }
        unknownBuf = '';
      }
      let best = '';
      for (const val of unknownValues.values()) {
        if (val.length > best.length) best = val;
      }
      if (best) {
        emittedProse = true;
        return { content: best, reasoning: '' };
      }
      return { content: '', reasoning: '' };
    },
  };
}

function extractGeminiObjectDelta(parsed: Record<string, unknown>): StreamTextDelta | null {
  const promptFeedback = parsed?.promptFeedback as Record<string, unknown> | undefined;
  const blockReason =
    typeof promptFeedback?.blockReason === 'string' ? promptFeedback.blockReason : undefined;

  const candidates = parsed?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return blockReason ? { content: '', reasoning: '', done: true, blockReason } : null;
  }
  const first = candidates[0] as Record<string, unknown>;
  if (!first || typeof first !== 'object') {
    return blockReason ? { content: '', reasoning: '', done: true, blockReason } : null;
  }
  const contentObj = first.content as Record<string, unknown> | undefined;
  const parts = Array.isArray(contentObj?.parts)
    ? (contentObj.parts as Record<string, unknown>[])
    : [];

  let content = '';
  let reasoning = '';
  for (const part of parts) {
    if (part?.functionCall && typeof part.functionCall === 'object') {
      const args = (part.functionCall as Record<string, unknown>).args;
      if (args && typeof args === 'object' && !Array.isArray(args)) {
        let fallbackBest = '';
        let gotProse = false;
        for (const [k, v] of Object.entries(args as Record<string, unknown>)) {
          if (typeof v !== 'string' || !v) continue;
          const norm = k.trim().toLowerCase();
          if (REASONING_TOOL_KEYS.has(norm)) {
            reasoning += v;
          } else if (PROSE_TOOL_KEYS.has(norm)) {
            content += v;
            gotProse = true;
          } else if (v.length > fallbackBest.length) {
            fallbackBest = v;
          }
        }
        if (!gotProse && fallbackBest) content += fallbackBest;
      }
      continue;
    }
    if (typeof part?.text !== 'string') continue;
    if (part.thought === true) {
      reasoning += part.text;
    } else {
      content += part.text;
    }
  }

  const finishReason = typeof first.finishReason === 'string' ? first.finishReason : undefined;

  return {
    content,
    reasoning,
    done: Boolean(finishReason || blockReason),
    finishReason,
    blockReason,
  };
}

export function extractOpenAISseDelta(event: SseEvent): StreamTextDelta | null {
  const payload = event.data.trim();
  if (!payload) return null;
  if (payload === '[DONE]') {
    return { content: '', reasoning: '', done: true };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return null;
  }

  // Tolerate Anthropic SSE proxies (content_block_delta)
  if (parsed?.type === 'content_block_delta' && parsed.delta && typeof parsed.delta === 'object') {
    const d = parsed.delta as Record<string, unknown>;
    if (d.type === 'text_delta' && typeof d.text === 'string') {
      return { content: d.text, reasoning: '', done: false };
    }
    if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
      return { content: '', reasoning: d.thinking, done: false };
    }
  }

  // Tolerate OpenAI Responses API SSE proxies (response.output_text.delta)
  if (parsed?.type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
    return { content: parsed.delta, reasoning: '', done: false };
  }
  if (parsed?.type === 'response.reasoning_summary_text.delta' && typeof parsed.delta === 'string') {
    return { content: '', reasoning: parsed.delta, done: false };
  }

  const choices = parsed?.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    // Some relays return native Gemini JSON/SSE even on an OpenAI-compatible route
    if (Array.isArray(parsed?.candidates) || parsed?.promptFeedback) {
      return extractGeminiObjectDelta(parsed);
    }
    return null;
  }
  const first = choices[0] as Record<string, unknown>;
  if (!first || typeof first !== 'object') return null;
  const delta = (first.delta ?? first.message ?? {}) as Record<string, unknown>;

  let content = '';
  let reasoning = '';
  if (typeof delta.content === 'string') {
    content = delta.content;
  } else if (Array.isArray(delta.content)) {
    for (const part of delta.content) {
      if (typeof part === 'string') {
        content += part;
      } else if (part && typeof part === 'object') {
        const p = part as Record<string, unknown>;
        if ((p.type === 'thinking' || p.type === 'reasoning') && typeof p.thinking === 'string') {
          reasoning += p.thinking;
        } else if ((p.type === 'thinking' || p.type === 'reasoning') && typeof p.text === 'string') {
          reasoning += p.text;
        } else if (typeof p.text === 'string') {
          content += p.text;
        }
      }
    }
  } else if (typeof delta.text === 'string') {
    content = delta.text;
  } else if (typeof first.text === 'string') {
    content = first.text;
  }

  if (typeof delta.reasoning_content === 'string') {
    reasoning += delta.reasoning_content;
  } else if (typeof delta.reasoning === 'string') {
    reasoning += delta.reasoning;
  } else if (typeof delta.thinking === 'string') {
    reasoning += delta.thinking;
  } else if (Array.isArray(delta.reasoning_details)) {
    for (const item of delta.reasoning_details) {
      if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).text === 'string') {
        reasoning += (item as Record<string, unknown>).text as string;
      }
    }
  }

  let toolCallArgDelta = '';
  const toolCalls = delta.tool_calls ?? first.tool_calls;
  if (Array.isArray(toolCalls) && toolCalls.length > 0) {
    const firstCall = toolCalls[0] as Record<string, unknown> | undefined;
    const fn = firstCall?.function as Record<string, unknown> | undefined;
    if (typeof fn?.arguments === 'string') {
      toolCallArgDelta += fn.arguments;
    }
  } else if (delta.function_call && typeof delta.function_call === 'object') {
    const fnCall = delta.function_call as Record<string, unknown>;
    if (typeof fnCall.arguments === 'string') {
      toolCallArgDelta += fnCall.arguments;
    }
  }

  const finishReason = typeof first.finish_reason === 'string' ? first.finish_reason : undefined;

  return {
    content,
    reasoning,
    ...(toolCallArgDelta ? { toolCallArgDelta } : {}),
    done: Boolean(finishReason),
    finishReason,
  };
}

export function extractGeminiSseDelta(event: SseEvent): StreamTextDelta | null {
  const payload = event.data.trim();
  if (!payload || payload === '[DONE]') {
    return payload === '[DONE]' ? { content: '', reasoning: '', done: true } : null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }

  // Tolerate non-streaming Gemini REST array payloads: [{ candidates: [...] }, ...]
  if (Array.isArray(parsed)) {
    let content = '';
    let reasoning = '';
    let finishReason: string | undefined;
    let blockReason: string | undefined;
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const d = extractGeminiObjectDelta(item as Record<string, unknown>);
      if (!d) continue;
      content += d.content;
      reasoning += d.reasoning;
      if (d.finishReason) finishReason = d.finishReason;
      if (d.blockReason) blockReason = d.blockReason;
    }
    if (!content && !reasoning && !finishReason && !blockReason) return null;
    return {
      content,
      reasoning,
      done: Boolean(finishReason || blockReason),
      finishReason,
      blockReason,
    };
  }

  if (!parsed || typeof parsed !== 'object') return null;
  return extractGeminiObjectDelta(parsed as Record<string, unknown>);
}
