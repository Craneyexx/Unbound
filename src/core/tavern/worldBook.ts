/**
 * SillyTavern World Info / Lorebook parser and scanner.
 * Supports object-map entries, array entries, character_book embedded lorebooks,
 * constant entries, regex keys, primary+secondary selective logic, and insertion depth/position.
 * Zero artificial limits on entry count or entry length.
 */

import { stripConnectionCredentials } from './sanitize.js';

export type WorldBookPosition =
  'before_char' | 'after_char' | 'before_an' | 'after_an' | 'at_depth';

export type SelectiveLogic = 'AND_ANY' | 'NOT_ALL' | 'NOT_ANY' | 'AND_ALL';

export interface WorldBookEntry {
  uid: string;
  /** A map key can differ from the author's uid. Neither is a UI list index. */
  sourceKey?: string;
  comment: string;
  content: string;
  keys: string[];
  secondaryKeys: string[];
  enabled: boolean;
  constant: boolean;
  selective: boolean;
  selectiveLogic: SelectiveLogic;
  caseSensitive: boolean;
  matchWholeWords: boolean;
  order: number;
  position: WorldBookPosition;
  /** Do not silently inject an outlet or an unfamiliar position as ordinary lore. */
  unsupportedPosition?: string;
  depth: number;
  role: 'system' | 'user' | 'assistant';
  scanDepth?: number;
  raw: Record<string, unknown>;
}

export interface TavernWorldBook {
  id: string;
  name: string;
  entries: WorldBookEntry[];
  scanDepth: number;
  enabled: boolean;
  raw: Record<string, unknown>;
  updatedAt: number;
}

type Fields = Record<string, unknown>;
const positions: WorldBookPosition[] = [
  'before_char',
  'after_char',
  'before_an',
  'after_an',
  'at_depth',
];
const logics: SelectiveLogic[] = ['AND_ANY', 'NOT_ALL', 'NOT_ANY', 'AND_ALL'];
const roles: WorldBookEntry['role'][] = ['system', 'user', 'assistant'];

function isObject(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function numberValue(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function depthValue(value: unknown): number | undefined {
  const n = numberValue(value);
  return n === undefined ? undefined : Math.max(0, Math.floor(n));
}

function flag(value: unknown, fallback = false): boolean {
  if (value == null) return fallback;
  return value === true || value === 1 || value === '1' || value === 'true';
}

function enumValue<T extends string>(options: readonly T[], raw: unknown): T | undefined {
  const n = numberValue(raw);
  if (n !== undefined) return options[n];
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return options.find((item) => item.toLowerCase() === key);
}

function positionOf(raw: Fields, ext: Fields): unknown {
  // Character Book uses before_char/after_char even when the ST extension
  // specifies a more precise destination (e.g. a depth or author's note).
  const base = raw.position;
  const value =
    base == null || base === 'before_char' || base === 'after_char' ? (ext.position ?? base) : base;
  switch (value) {
    case 'an_top':
      return 'before_an';
    case 'an_bottom':
      return 'after_an';
    case 'before_preset':
      return 'before_char';
    case 'after_preset':
      return 'after_char';
    default:
      return value ?? 'before_char';
  }
}

/** Accept lines or comma-separated values. A comma in /x{2,4}/ is part of the pattern. */
export function splitWorldBookKeys(text: string): string[] {
  const keys: string[] = [];
  const pattern =
    /\/(?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\r\n])*\]|[^/\\[\r\n])*\/[a-z]*[ \t]*(?=[,，\r\n]|$)/iy;
  const separators = /[,，\r\n]/;
  let i = 0;
  while (i < text.length) {
    if (separators.test(text[i]) || /\s/.test(text[i])) {
      i += 1;
      continue;
    }
    const start = i;
    pattern.lastIndex = i;
    if (text[i] === '/' && pattern.test(text)) {
      i = pattern.lastIndex;
    } else {
      while (i < text.length && !separators.test(text[i])) i += 1;
    }
    keys.push(text.slice(start, i).trim());
  }
  return keys;
}

function toStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x ?? '').trim()).filter(Boolean);
  return typeof raw === 'string' ? splitWorldBookKeys(raw) : [];
}

export function normalizeWorldBookEntry(
  raw: Fields,
  fallbackUid: string,
  book: Fields = {},
): WorldBookEntry {
  const ext = isObject(raw.extensions) ? raw.extensions : {};
  const value = (key: string, alias = key) => raw[key] ?? raw[alias] ?? ext[key] ?? ext[alias];
  const destination = positionOf(raw, ext);
  const position = enumValue(positions, destination);
  const secondaryKeys = toStringList(
    value('keysecondary', 'secondary_keys') ?? raw.secondaryKeys ?? ext.secondaryKeys,
  );
  return {
    uid: String(raw.uid ?? raw.id ?? fallbackUid),
    comment: String(raw.comment ?? raw.name ?? ''),
    content: typeof raw.content === 'string' ? raw.content : '',
    keys: toStringList(raw.key ?? raw.keys),
    secondaryKeys,
    enabled: !flag(raw.disable ?? raw.disabled) && flag(raw.enabled, true),
    constant: flag(raw.constant),
    selective: flag(raw.selective, secondaryKeys.length > 0),
    selectiveLogic: enumValue(logics, value('selectiveLogic', 'selective_logic')) ?? 'AND_ANY',
    caseSensitive: flag(
      value('caseSensitive', 'case_sensitive') ?? book.caseSensitive ?? book.case_sensitive,
    ),
    matchWholeWords: flag(
      value('matchWholeWords', 'match_whole_words') ??
        book.matchWholeWords ??
        book.match_whole_words,
    ),
    order: numberValue(raw.order ?? raw.insertion_order) ?? 100,
    position: position ?? 'before_char',
    ...(position ? {} : { unsupportedPosition: String(destination) }),
    depth: depthValue(value('depth')) ?? 4,
    role: enumValue(roles, value('role')) ?? 'system',
    scanDepth: depthValue(value('scanDepth', 'scan_depth')),
    raw,
  };
}

export function parseWorldBookObject(
  input: unknown,
  fallbackName = '导入的世界书',
): TavernWorldBook {
  const clean = stripConnectionCredentials(input).value;
  if (!Array.isArray(clean) && !isObject(clean)) throw new Error('世界书 JSON 格式无效。');

  const root: Fields = Array.isArray(clean) ? { entries: clean } : clean;
  const embedded = root.character_book ?? (isObject(root.data) ? root.data.character_book : null);
  const raw = root.entries == null && isObject(embedded) ? embedded : root;
  const rows = Array.isArray(raw.entries) || isObject(raw.entries) ? raw.entries : {};
  const entries: WorldBookEntry[] = [];
  const ids = new Set<string>();
  for (const [key, row] of Object.entries(rows)) {
    if (!isObject(row)) continue;
    const entry = normalizeWorldBookEntry(row, key, raw);
    entry.sourceKey = key;
    // Some exports repeat uid. Keep both rows addressable without changing raw.uid.
    if (ids.has(entry.uid)) {
      let uid = `${entry.uid}#${key}`;
      while (ids.has(uid)) uid += '#';
      entry.uid = uid;
    }
    ids.add(entry.uid);
    entries.push(entry);
  }
  return {
    id: `wb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: (typeof raw.name === 'string' && raw.name.trim()) || fallbackName,
    entries,
    scanDepth: depthValue(raw.scan_depth ?? raw.scanDepth) ?? 8,
    enabled: flag(raw.enabled, true) && !flag(raw.disable),
    raw,
    updatedAt: Date.now(),
  };
}

export function parseWorldBookJson(
  rawJson: string,
  fallbackName = '导入的世界书',
): TavernWorldBook {
  return parseWorldBookObject(JSON.parse(rawJson.replace(/^\uFEFF/, '')), fallbackName);
}

/** Overlay the edited fields and any aliases present in the source. Do not
 * resurrect old alias values after e.g. clearing scanDepth or enabling a row. */
function exportEntry(entry: WorldBookEntry): Fields {
  const original = entry.raw;
  const fields: Fields = {
    uid: original.uid ?? original.id ?? entry.uid,
    key: entry.keys,
    keysecondary: entry.secondaryKeys,
    comment: entry.comment,
    content: entry.content,
    constant: entry.constant,
    disable: !entry.enabled,
    order: entry.order,
    selective: entry.selective,
    selectiveLogic: logics.indexOf(entry.selectiveLogic),
    caseSensitive: entry.caseSensitive,
    matchWholeWords: entry.matchWholeWords,
    depth: entry.depth,
    scanDepth: entry.scanDepth ?? null,
    role: roles.indexOf(entry.role),
  };
  if (entry.unsupportedPosition === undefined) fields.position = positions.indexOf(entry.position);
  const aliases: Fields = {
    keys: entry.keys,
    secondary_keys: entry.secondaryKeys,
    secondaryKeys: entry.secondaryKeys,
    enabled: entry.enabled,
    disabled: !entry.enabled,
    insertion_order: entry.order,
    selective_logic: fields.selectiveLogic,
    case_sensitive: entry.caseSensitive,
    match_whole_words: entry.matchWholeWords,
    scan_depth: fields.scanDepth,
  };
  const updated = { ...original, ...fields };
  // If 'name' supplied the title, keep it in sync. When both fields were
  // provided with distinct values, the author's independent name is metadata.
  if (
    typeof original.name === 'string' &&
    (original.comment == null || original.name === original.comment)
  ) {
    updated.name = entry.comment;
  }
  for (const [key, value] of Object.entries(aliases)) {
    if (key in original) updated[key] = value;
  }
  if (isObject(original.extensions)) {
    const ext = { ...original.extensions };
    for (const key of [
      'position',
      'role',
      'depth',
      'keysecondary',
      'secondary_keys',
      'secondaryKeys',
      'selectiveLogic',
      'selective_logic',
      'caseSensitive',
      'case_sensitive',
      'matchWholeWords',
      'match_whole_words',
      'scanDepth',
      'scan_depth',
    ]) {
      if (key in ext && (key in fields || key in aliases))
        ext[key] = fields[key] ?? aliases[key] ?? null;
    }
    updated.extensions = ext;
  }
  return updated;
}

/** Both file export and the WKWebView clipboard path retain extension data. */
function currentWorldBookFields(wb: TavernWorldBook) {
  const rows = new Map<string, unknown>();
  const source = wb.raw.entries;
  if (Array.isArray(source) || isObject(source)) {
    for (const [key, item] of Object.entries(source)) {
      if (!isObject(item)) rows.set(key, item);
    }
  }
  const reserved = new Set(wb.entries.map((entry) => entry.sourceKey));
  let next = 0;
  // Integer object keys enumerate first. Filling a hole (e.g. 0 in {5,31})
  // changes the order of equal-priority items after an export/import cycle.
  let prefix = '';
  for (const key of reserved) {
    if (key === undefined) continue;
    const index = Number(key);
    if (Number.isInteger(index) && index >= 0 && index < 2 ** 32 - 1 && String(index) === key) {
      next = Math.max(next, index + 1);
    } else prefix = 'entry_';
  }
  for (const entry of wb.entries) {
    let key = entry.sourceKey;
    if (key === undefined || rows.has(key)) {
      do key = prefix + String(next++);
      while (reserved.has(key) || rows.has(key));
    }
    rows.set(key, exportEntry(entry));
  }
  return stripConnectionCredentials({
    ...wb.raw,
    name: wb.name,
    enabled: wb.enabled,
    ...('disable' in wb.raw ? { disable: !wb.enabled } : {}),
    scan_depth: wb.scanDepth,
    ...('scanDepth' in wb.raw ? { scanDepth: wb.scanDepth } : {}),
    entries: Object.fromEntries(rows),
  }).value;
}

export function serializeWorldBookJson(wb: TavernWorldBook): string {
  return JSON.stringify(currentWorldBookFields(wb), null, 2);
}

/** Do not include deleted entries or their old text in the source snapshot. */
export function currentWorldBook(wb: TavernWorldBook): TavernWorldBook {
  return {
    ...wb,
    raw: currentWorldBookFields(wb),
    entries: wb.entries.map((entry) => ({
      ...entry,
      raw: exportEntry(entry),
    })),
  };
}

interface Corpus {
  text: string;
  folded?: string;
}

function matchKey(corpus: Corpus, key: string, entry: WorldBookEntry): boolean | undefined {
  if (!key) return false;
  const end = key.lastIndexOf('/');
  if (key.startsWith('/') && end > 0) {
    try {
      return new RegExp(key.slice(1, end), key.slice(end + 1)).test(corpus.text);
    } catch {
      return undefined;
    }
  }
  if (!entry.caseSensitive && corpus.folded === undefined)
    corpus.folded = corpus.text.toLowerCase();
  const text = entry.caseSensitive ? corpus.text : (corpus.folded ?? corpus.text);
  const target = entry.caseSensitive ? key : key.toLowerCase();
  if (!entry.matchWholeWords || /\s/.test(target)) return text.includes(target);

  // Tavern uses non-word surroundings for a single key. Look up literals
  // directly so punctuation, CJK and very long terms need no dynamic regex.
  for (let at = text.indexOf(target); at !== -1; at = text.indexOf(target, at + 1)) {
    const after = at + target.length;
    if ((!at || !/\w/.test(text[at - 1])) && (after === text.length || !/\w/.test(text[after]))) {
      return true;
    }
  }
  return false;
}

export interface ActivatedWorldBookEntry {
  bookId: string;
  bookName: string;
  entry: WorldBookEntry;
  matchedBy: 'constant' | 'keyword';
}

export interface WorldBookEvidence extends ActivatedWorldBookEntry {
  matchedKeys: string[];
  matchedSecondaryKeys: string[];
  accepted: boolean;
  reason: string;
}

/** Pure scan shared by the workbench and actual prompt assembly. Every row,
 * including a disabled or filtered one, has an explanation for the inspector. */
export function inspectWorldBooks(
  books: TavernWorldBook[],
  recentMessages: string[],
  extraContextText = '',
  expandKey?: (key: string) => string,
): WorldBookEvidence[] {
  const evidence: WorldBookEvidence[] = [];
  const windows = new Map<number, WorldBookEvidence[]>();
  for (const book of books) {
    for (const entry of book.entries) {
      const row: WorldBookEvidence = {
        bookId: book.id,
        bookName: book.name,
        entry,
        matchedBy: entry.constant ? 'constant' : 'keyword',
        matchedKeys: [],
        matchedSecondaryKeys: [],
        accepted: false,
        reason: '',
      };
      evidence.push(row);
      if (!book.enabled) row.reason = '世界书已停用';
      else if (!entry.enabled) row.reason = '条目已停用';
      else if (entry.unsupportedPosition !== undefined) row.reason = '尚未适配此插入位置';
      else if (!entry.content.trim()) row.reason = '设定正文为空';
      else if (entry.constant) {
        row.reason = '常驻';
        row.accepted = true;
      } else {
        const depth = Math.min(recentMessages.length, entry.scanDepth ?? book.scanDepth);
        const group = windows.get(depth) ?? [];
        group.push(row);
        windows.set(depth, group);
      }
    }
  }

  // Share case folding across every entry with the same window. Examining one
  // window at a time avoids retaining a full copy of the chat per scan depth.
  for (const [depth, rows] of windows) {
    const tail = recentMessages
      .slice(recentMessages.length - depth)
      .filter(Boolean)
      .join('\n');
    const corpus = { text: [extraContextText, tail].filter(Boolean).join('\n') };
    for (const row of rows) {
      const { entry } = row;
      let invalid = false;
      const matches = (key: string) => {
        const result = matchKey(
          corpus,
          expandKey && key.includes('{{') ? expandKey(key) : key,
          entry,
        );
        if (result === undefined) invalid = true;
        return result;
      };
      row.matchedKeys = entry.keys.filter(matches);
      if (!row.matchedKeys.length) {
        row.reason = invalid ? '主关键词正则无效' : '主关键词未命中';
        continue;
      }
      if (entry.selective && entry.secondaryKeys.length) {
        invalid = false;
        row.matchedSecondaryKeys = entry.secondaryKeys.filter(matches);
        const any = row.matchedSecondaryKeys.length > 0;
        const all = row.matchedSecondaryKeys.length === entry.secondaryKeys.length;
        const pass = { AND_ANY: any, AND_ALL: all, NOT_ANY: !any, NOT_ALL: !all };
        if (invalid || !pass[entry.selectiveLogic]) {
          row.reason = invalid ? '次关键词正则无效' : `次关键词未满足 ${entry.selectiveLogic}`;
          continue;
        }
      }
      row.reason = '关键词命中';
      row.accepted = true;
    }
  }
  return evidence;
}

export function scanWorldBooks(
  books: TavernWorldBook[],
  recentMessages: string[],
  extraContextText = '',
): ActivatedWorldBookEntry[] {
  return inspectWorldBooks(books, recentMessages, extraContextText)
    .filter((row) => row.accepted)
    .sort((a, b) => a.entry.order - b.entry.order);
}
