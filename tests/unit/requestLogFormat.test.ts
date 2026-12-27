import { describe, expect, it } from 'vitest';
import {
  estimateSingleMessageTokens,
  extractSamplingSummary,
  formatRequestDuration,
  parseLoreHitString,
} from '@core/theater/requestLog.js';

describe('requestLog readability helpers', () => {
  it('formats durations naturally for ms, seconds, and minutes', () => {
    expect(formatRequestDuration(420)).toBe('420 ms');
    expect(formatRequestDuration(12400)).toBe('12.4s');
    expect(formatRequestDuration(78877)).toBe('1分18.9秒');
  });

  it('parses formatted world book hit strings into structured card fields', () => {
    const raw =
      '《神秘复苏》 · 拆书世界书 · 黄金的绝对隔绝性 · 关键词 黄金 / 厉鬼 · before_char · 【黄金的绝对隔绝性】高纯度黄金可阻断绝大多数灵异力量。';
    const parsed = parseLoreHitString(raw);
    expect(parsed.bookName).toBe('《神秘复苏》');
    expect(parsed.entryTitle).toBe('拆书世界书 · 黄金的绝对隔绝性');
    expect(parsed.keywords).toEqual(['黄金', '厉鬼']);
    expect(parsed.positionLabel).toBe('角色前');
    expect(parsed.content).toBe('【黄金的绝对隔绝性】高纯度黄金可阻断绝大多数灵异力量。');
  });

  it('falls back safely without losing text on non-standard hit strings', () => {
    const raw = '一段旧格式的世界书命中内容';
    expect(parseLoreHitString(raw)).toEqual({
      entryTitle: '命中条目',
      keywords: [],
      content: raw,
    });
  });

  it('extracts sampling parameter summary chips and estimates single message tokens', () => {
    expect(
      extractSamplingSummary({
        model: 'gemini-4-neon',
        temperature: 0.85,
        top_p: 0.95,
        max_tokens: 4096,
        stream: true,
      }),
    ).toEqual([
      { label: 'Temp', value: '0.85' },
      { label: 'Top-P', value: '0.95' },
      { label: 'Max', value: '4096' },
      { label: 'Stream', value: '流式' },
    ]);
    expect(estimateSingleMessageTokens('雾气漫过青石桥')).toBeGreaterThan(6);
  });
});
