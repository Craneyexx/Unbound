import { describe, expect, it } from 'vitest';
import {
  createSseParser,
  createToolCallArgumentExtractor,
  extractGeminiSseDelta,
  extractOpenAISseDelta,
} from '@core/ai/sseParser.js';

describe('createSseParser', () => {
  it('reassembles events split across arbitrary chunk and CRLF boundaries', () => {
    const parser = createSseParser();
    const out1 = parser.feed('event: delta\r');
    const out2 = parser.feed('\ndata: {"choices":[{"delta":{"content":"纸页"}}]}\r\n');
    const out3 = parser.feed('\r\n: keep-alive\n\ndata: [DONE]\n\n');

    expect(out1).toEqual([]);
    expect(out2).toEqual([]);
    expect(out3).toHaveLength(2);
    expect(out3[0]).toEqual({
      event: 'delta',
      data: '{"choices":[{"delta":{"content":"纸页"}}]}',
    });
    expect(out3[1]).toEqual({
      event: 'message',
      data: '[DONE]',
    });
  });

  it('joins multi-line data fields and handles very large payloads without truncation', () => {
    const parser = createSseParser();
    const hugeChunk = '未完待续'.repeat(40_000); // > 480 KB UTF-8
    const events = [
      ...parser.feed(`data: line-1\ndata: ${hugeChunk}\n\n`),
      ...parser.flush(),
    ];

    expect(events).toHaveLength(1);
    expect(events[0].data).toBe(`line-1\n${hugeChunk}`);
  });

  it('extracts OpenAI content, reasoning_content, and [DONE]', () => {
    const d1 = extractOpenAISseDelta({
      event: 'message',
      data: JSON.stringify({
        choices: [{ delta: { reasoning_content: '思考中', content: '正文' }, finish_reason: null }],
      }),
    });
    expect(d1).toEqual({
      content: '正文',
      reasoning: '思考中',
      done: false,
      finishReason: undefined,
    });

    const d2 = extractOpenAISseDelta({ event: 'message', data: '[DONE]' });
    expect(d2).toEqual({ content: '', reasoning: '', done: true });
  });

  it('extracts Gemini SSE thought and text parts', () => {
    const delta = extractGeminiSseDelta({
      event: 'message',
      data: JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                { text: '内部推演', thought: true },
                { text: '故事展开' },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      }),
    });
    expect(delta).toEqual({
      content: '故事展开',
      reasoning: '内部推演',
      done: true,
      finishReason: 'STOP',
    });
  });

  it('incrementally extracts OpenAI tool_calls JSON arguments and Gemini functionCall args', () => {
    const ext = createToolCallArgumentExtractor();
    const chunks = [
      '{"think_nya":"软萌思考\\',
      'n第二行","game_content":"第一幕正文\\n\\"对话\\""}',
    ];
    let reasoning = '';
    let content = '';
    for (const c of chunks) {
      const part = ext.feed(c);
      reasoning += part.reasoning;
      content += part.content;
    }
    const tail = ext.flush();
    reasoning += tail.reasoning;
    content += tail.content;
    expect(reasoning).toBe('软萌思考\n第二行');
    expect(content).toBe('第一幕正文\n"对话"');

    // Unknown key fallback flushes longest string value so reply is never empty
    const unknownExt = createToolCallArgumentExtractor();
    const u1 = unknownExt.feed('{"status":"ok","narrative":"未知字段正文"}');
    const u2 = unknownExt.flush();
    expect(u1.content + u2.content).toBe('未知字段正文');

    // OpenAI SSE tool_calls delta
    const oaiTool = extractOpenAISseDelta({
      event: 'message',
      data: JSON.stringify({
        choices: [{ delta: { tool_calls: [{ function: { arguments: '{"game_content":"hi"}' } }] } }],
      }),
    });
    expect(oaiTool?.toolCallArgDelta).toBe('{"game_content":"hi"}');

    // Gemini functionCall part
    const gemTool = extractGeminiSseDelta({
      event: 'message',
      data: JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ functionCall: { name: 'soliumbra_reply', args: { think_nya: '喵思', game_content: '喵文' } } }],
            },
            finishReason: 'STOP',
          },
        ],
      }),
    });
    expect(gemTool).toEqual({
      content: '喵文',
      reasoning: '喵思',
      done: true,
      finishReason: 'STOP',
    });
  });
});
