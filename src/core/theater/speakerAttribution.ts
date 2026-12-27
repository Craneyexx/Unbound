/**
 * Background AI Dialogue Speaker Attribution (Pure TS).
 *
 * Strictly auxiliary & non-destructive:
 * - Never mutates saved story prose; attaches optional `dialogueSpeakers` tags onto a turn.
 * - Uses the user's configured `summary` (fast/auxiliary) route to resolve pronouns (`他`/`她`),
 *   multi-character paragraphs, and unnamed scene roles (`前排高马尾女生`, `保安大爷`).
 * - Falls back gracefully to deterministic local chunker whenever offline or disabled.
 *
 * Zero React, DOM, Three.js, or Capacitor imports.
 */

import type { PromptChatMessage } from '@core/ai/client.js';
import { cleanRecapProse } from './actNumbering.js';

export interface DialogueSpeakerTag {
  quote: string;
  speaker: string;
}

const INVALID_SPEAKERS = new Set([
  '他',
  '她',
  '它',
  '你',
  '我',
  '众人',
  '大家',
  '未知',
  '不明',
  '旁白',
  '无',
  'none',
  'unknown',
  'null',
  'n/a',
]);

function normalizeQuoteForMatch(raw: string): string {
  return raw
    .trim()
    .replace(/^[“「『"']+|[”」』"']+$/g, '')
    .replace(/\s+/g, '');
}

export function buildSpeakerAttributionMessages(options: {
  prose: string;
  knownCastNames?: readonly string[];
  protagonistName?: string;
}): PromptChatMessage[] {
  const cleanProse = cleanRecapProse(options.prose);
  const castHint = options.knownCastNames?.filter((n) => n.trim()).join('、') || '';
  const system = [
    '你是交互式小说的【对白说话人识别器】（仅输出严格合法的 JSON 数组，不要解释）。',
    '请找出正文中所有由人物说出的台词引号内容，并判断每句台词真正的说话人姓名或简短角色称谓。',
    '规则：',
    '1. 严格区分“说话人”与“听话人/被记录或谈论的对象”（如“张伟冲你和杨间嘀咕”说话人是张伟，绝不是杨间；场景切换如“与此同时/另一边”后严禁沿用上一场景人物）。',
    '2. 根据上下文代词（他/她）与前文动作推断说话人；若尚未公布姓名，可用极简称谓（如“前排高马尾女生”“年轻女祭司”“保安大爷”）。',
    '3. 仅标注人物张口说出的话或传音；若是写下的字、簿册/值守簿记录、碑文、信件、纸条、玉简、招牌、告示、屏幕消息、纯心中默念、拟声词、动物叫声或句中强调词（如“喵”“汪”“砰”“无服务”“合闸”“咔哒”），以及确实无法确定谁说的，必须跳过该条或 speaker 填空字符串 ""。',
    '4. 尽量复用已给出的人物档案姓名，保持前后一致。',
    '5. 输出格式：[{"quote":"完整台词原文（含或不含引号均可）","speaker":"说话人"}]',
  ].join('\n');

  const user = [
    options.protagonistName?.trim() ? `主角姓名：${options.protagonistName.trim()}` : '',
    castHint ? `已知出场人物：${castHint}` : '',
    `待识别正文：\n${cleanProse}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function parseSpeakerAttributionJson(
  raw: string,
  prose: string,
): DialogueSpeakerTag[] {
  if (!raw.trim() || !prose.trim()) return [];
  const stripped = raw
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const arrStart = stripped.indexOf('[');
  const arrEnd = stripped.lastIndexOf(']');
  if (arrStart === -1 || arrEnd <= arrStart) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped.slice(arrStart, arrEnd + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const normalizedProse = prose.replace(/\s+/g, '');
  const out: DialogueSpeakerTag[] = [];
  const seen = new Set<string>();

  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawQuote = typeof obj.quote === 'string' ? obj.quote.trim() : '';
    const rawSpeaker = typeof obj.speaker === 'string' ? obj.speaker.trim() : '';
    const speaker = rawSpeaker.replace(/^[「“『"'\s]+|[」”』"'\s]+$/g, '').trim();
    if (!rawQuote || !speaker || speaker.length > 16) continue;
    if (INVALID_SPEAKERS.has(speaker.toLowerCase())) continue;

    const normQuote = normalizeQuoteForMatch(rawQuote);
    if (normQuote.length < 1) continue;
    // Verify the quoted text actually appears in the prose (prevents hallucinated lines).
    if (!normalizedProse.includes(normQuote)) continue;

    const key = normQuote;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ quote: rawQuote, speaker });
  }

  return out;
}

export function matchAiSpeakerForQuote(
  quoteText: string,
  tags?: readonly DialogueSpeakerTag[],
): string | null {
  if (!tags || tags.length === 0) return null;
  const target = normalizeQuoteForMatch(quoteText);
  if (!target) return null;

  for (const tag of tags) {
    if (!tag.speaker.trim()) continue;
    const normTag = normalizeQuoteForMatch(tag.quote);
    if (!normTag) continue;
    if (normTag === target) return tag.speaker.trim();
  }
  for (const tag of tags) {
    if (!tag.speaker.trim()) continue;
    const normTag = normalizeQuoteForMatch(tag.quote);
    if (normTag.length >= 2 && (target.includes(normTag) || normTag.includes(target))) {
      return tag.speaker.trim();
    }
  }
  return null;
}
