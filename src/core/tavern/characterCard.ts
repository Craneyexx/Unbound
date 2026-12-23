import { cardPicture, decodeCardBytes, isPngBytes, pngChunks } from './cardImage.js';
import { normalizeRegexScript, type TavernRegexScript } from './regexPipeline.js';
import { stripConnectionCredentials } from './sanitize.js';
import { parseWorldBookObject, type TavernWorldBook } from './worldBook.js';

export interface TavernCharacterCard {
  id: string;
  specVersion: 'v1' | 'v2' | 'v3';
  name: string;
  description: string;
  personality: string;
  scenario: string;
  firstMes: string;
  mesExample: string;
  systemPrompt: string;
  postHistoryInstructions: string;
  alternateGreetings: string[];
  creatorNotes: string;
  tags: string[];
  embeddedWorldBook?: TavernWorldBook;
  embeddedRegexScripts: TavernRegexScript[];
  avatarDataUrl?: string;
  raw: Record<string, unknown>;
  updatedAt: number;
}

export { isPngBytes } from './cardImage.js';

/** Prefer a usable ccv3 payload, retaining a valid chara fallback on dual-format PNGs. */
export function extractCardJsonFromPng(bytes: Uint8Array): string {
  if (!isPngBytes(bytes)) throw new Error('不是有效的 PNG 文件。');
  const utf8 = new TextDecoder('utf-8');
  let chara: string | undefined;
  for (const { type, data } of pngChunks(bytes)) {
    if (type !== 'tEXt' && type !== 'iTXt') continue;
    const nul = data.indexOf(0);
    if (nul < 1) continue;
    const keyword = utf8.decode(data.subarray(0, nul)).toLowerCase();
    if (keyword !== 'chara' && keyword !== 'ccv3') continue;
    let start = nul + 1;
    if (type === 'iTXt') {
      if (data[start] !== 0) continue;
      const langEnd = data.indexOf(0, start + 2);
      const labelEnd = langEnd < 0 ? -1 : data.indexOf(0, langEnd + 1);
      if (labelEnd < 0) continue;
      start = labelEnd + 1;
    }
    try {
      const raw = utf8.decode(data.subarray(start)).trim();
      const json = raw.startsWith('{') ? raw : utf8.decode(decodeCardBytes(raw));
      const value = JSON.parse(json);
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      if (keyword === 'ccv3') return json;
      chara = json;
    } catch {
      // Some dual-format cards carry an empty or malformed first chunk.
    }
  }
  if (!chara) throw new Error('PNG 中没有可读取的角色卡数据（chara / ccv3）。');
  return chara;
}

export function parseCharacterCardJson(
  rawJson: string,
  options?: { avatarDataUrl?: string; fallbackName?: string },
): TavernCharacterCard {
  const parsed = JSON.parse(rawJson.replace(/^\uFEFF/, '')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('角色卡 JSON 顶层必须是对象。');
  }

  const sanitizedRoot = stripConnectionCredentials(parsed as Record<string, unknown>).value;
  const spec = typeof sanitizedRoot.spec === 'string' ? sanitizedRoot.spec : '';
  const dataObj =
    sanitizedRoot.data &&
    typeof sanitizedRoot.data === 'object' &&
    !Array.isArray(sanitizedRoot.data)
      ? (sanitizedRoot.data as Record<string, unknown>)
      : sanitizedRoot;

  let specVersion: 'v1' | 'v2' | 'v3' = 'v1';
  if (spec === 'chara_card_v3' || sanitizedRoot.spec_version === '3.0') {
    specVersion = 'v3';
  } else if (spec === 'chara_card_v2' || sanitizedRoot.data) {
    specVersion = 'v2';
  }

  const pickStr = (key: string): string => {
    const val = dataObj[key] ?? sanitizedRoot[key];
    return typeof val === 'string' ? val : '';
  };

  const name = pickStr('name').trim() || options?.fallbackName?.trim() || '未命名角色';
  const altRaw = dataObj.alternate_greetings ?? sanitizedRoot.alternate_greetings;
  const alternateGreetings = Array.isArray(altRaw)
    ? altRaw.filter((g): g is string => typeof g === 'string')
    : [];

  const tagsRaw = dataObj.tags ?? sanitizedRoot.tags;
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw.map((t) => String(t ?? '').trim()).filter(Boolean)
    : [];

  let embeddedWorldBook: TavernWorldBook | undefined;
  const rawBook = dataObj.character_book ?? sanitizedRoot.character_book;
  if (rawBook && typeof rawBook === 'object') {
    try {
      embeddedWorldBook = parseWorldBookObject(rawBook, `${name} · 内嵌世界书`);
    } catch {
      // Tolerant import: ignore malformed optional character_book
    }
  }

  const extensions =
    dataObj.extensions && typeof dataObj.extensions === 'object'
      ? (dataObj.extensions as Record<string, unknown>)
      : {};
  const rootExt = sanitizedRoot.extensions as Record<string, unknown> | undefined;
  const rules = extensions.regex_scripts ?? rootExt?.regex_scripts ?? dataObj.regex_scripts;
  const rawRegexList = Array.isArray(rules) ? rules : [];
  const embeddedRegexScripts = rawRegexList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => normalizeRegexScript(item, `card_rx_${idx}`))
    .filter((r) => r.findRegex.length > 0);

  return {
    id: `card_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    specVersion,
    name,
    description: pickStr('description'),
    personality: pickStr('personality'),
    scenario: pickStr('scenario'),
    firstMes: pickStr('first_mes'),
    mesExample: pickStr('mes_example'),
    systemPrompt: pickStr('system_prompt'),
    postHistoryInstructions: pickStr('post_history_instructions'),
    alternateGreetings,
    creatorNotes: pickStr('creator_notes'),
    tags,
    embeddedWorldBook,
    embeddedRegexScripts,
    avatarDataUrl: options?.avatarDataUrl,
    raw: sanitizedRoot,
    updatedAt: Date.now(),
  };
}

export function parseCharacterCardBytes(fileName: string, bytes: Uint8Array): TavernCharacterCard {
  const fallbackName = fileName.replace(/\.(png|json)$/i, '');
  if (isPngBytes(bytes)) {
    const jsonText = extractCardJsonFromPng(bytes);
    return parseCharacterCardJson(jsonText, {
      avatarDataUrl: cardPicture(bytes),
      fallbackName,
    });
  }
  const jsonText = new TextDecoder('utf-8').decode(bytes);
  return parseCharacterCardJson(jsonText, { fallbackName });
}

/** Keep the source spec and extension data in the library. Only the exported copy is V2. */
function fields(card: TavernCharacterCard) {
  return {
    name: card.name,
    description: card.description,
    personality: card.personality,
    scenario: card.scenario,
    first_mes: card.firstMes,
    mes_example: card.mesExample,
    system_prompt: card.systemPrompt,
    post_history_instructions: card.postHistoryInstructions,
    alternate_greetings: card.alternateGreetings,
    creator_notes: card.creatorNotes,
    tags: card.tags,
  };
}

export function updateCardSource(card: TavernCharacterCard): TavernCharacterCard {
  const root = { ...card.raw };
  const values = fields(card);
  if (root.data && typeof root.data === 'object' && !Array.isArray(root.data)) {
    root.data = { ...root.data, ...values };
    for (const [name, value] of Object.entries(values)) {
      if (Object.prototype.hasOwnProperty.call(root, name)) root[name] = value;
    }
  } else Object.assign(root, values);
  return { ...card, raw: stripConnectionCredentials(root).value, updatedAt: Date.now() };
}

export function serializeCharacterCardV2(card: TavernCharacterCard): string {
  const root = updateCardSource(card).raw;
  const source =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;
  const data = {
    creator: '',
    character_version: '',
    extensions: root.extensions ?? {},
    ...(root.character_book ? { character_book: root.character_book } : {}),
    ...source,
    ...fields(card),
  };
  return JSON.stringify({ ...root, spec: 'chara_card_v2', spec_version: '2.0', data }, null, 2);
}
