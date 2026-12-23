/**
 * Reader Depth Pure-TS Engines:
 * 1. User Body Font Store (magic-byte SFNT/WOFF/WOFF2 validation, deduplication, per-book preference)
 * 2. Smooth Sub-Pixel Auto-Read Motion Accumulator (drop-frame guard, zero stepped jerks)
 * 3. Natural Chinese/English Narration Phrase Slicer (respects decimals like 3.14 & closing quotes)
 *
 * Pure TypeScript (zero React/DOM/Capacitor imports, zero artificial caps).
 */

import type { FilePort, StoragePort } from '@core/ports/index.js';

// ============================================================================
// 1. User Body Font Library (Independent of Books & Reading Progress)
// ============================================================================

export type FontFormat = 'ttf' | 'otf' | 'woff' | 'woff2';

export interface UserFontRecord {
  id: string;
  displayName: string;
  fileName: string;
  format: FontFormat;
  mimeType: string;
  filePath: string;
  byteSize: number;
  fingerprint: string;
  createdAt: number;
}

const FONTS_COL = 'user_fonts';
const BOOK_FONT_PREF_COL = 'book_font_prefs';

/**
 * Verifies real binary font headers rather than trusting file extensions.
 * Supports TrueType (0x00010000 / 'true'), OpenType CFF ('OTTO'), WOFF ('wOFF'), and WOFF2 ('wOF2').
 */
export function detectVerifiedFontFormat(
  bytes: Uint8Array,
): { format: FontFormat; mimeType: string } | null {
  if (bytes.byteLength < 12) return null;
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];

  // TrueType SFNT: 00 01 00 00 or 'true' (74 72 75 65)
  if (
    (b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) ||
    (b0 === 0x74 && b1 === 0x72 && b2 === 0x75 && b3 === 0x65)
  ) {
    return { format: 'ttf', mimeType: 'font/ttf' };
  }
  // OpenType CFF: 'OTTO' (4F 54 54 4F)
  if (b0 === 0x4f && b1 === 0x54 && b2 === 0x54 && b3 === 0x4f) {
    return { format: 'otf', mimeType: 'font/otf' };
  }
  // WOFF: 'wOFF' (77 4F 46 46)
  if (b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && b3 === 0x46) {
    return { format: 'woff', mimeType: 'font/woff' };
  }
  // WOFF2: 'wOF2' (77 4F 46 32)
  if (b0 === 0x77 && b1 === 0x4f && b2 === 0x46 && b3 === 0x32) {
    return { format: 'woff2', mimeType: 'font/woff2' };
  }
  return null;
}

function computeContentFingerprint(bytes: Uint8Array): string {
  // Fast deterministic dual 32-bit FNV-1a digest + length for deduplication
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i += 1) {
    const v = bytes[i];
    h1 = Math.imul(h1 ^ v, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (v + (i & 0xff)), 0x85ebca6b) >>> 0;
  }
  return `${bytes.length.toString(16)}_${h1.toString(16).padStart(8, '0')}_${h2.toString(16).padStart(8, '0')}`;
}

export function sanitizeFontDisplayName(fileName: string): string {
  const base = fileName
    .replace(/\.(ttf|otf|woff2|woff)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/[\r\n\t<>]/g, '')
    .trim();
  return base || '自定义字体';
}

export class UserFontStore {
  constructor(
    private readonly storage: StoragePort,
    private readonly files: FilePort,
  ) {}

  async listFonts(): Promise<UserFontRecord[]> {
    const rows = await this.storage.list(FONTS_COL);
    return rows
      .map((r) => r.payload as unknown as UserFontRecord)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async importFont(
    fileName: string,
    bytes: Uint8Array,
  ): Promise<{ deduplicated: boolean; font: UserFontRecord }> {
    const detected = detectVerifiedFontFormat(bytes);
    if (!detected) {
      throw new Error('文件不是有效的 TTF / OTF / WOFF / WOFF2 字体（魔数校验未通过）。');
    }

    const fingerprint = computeContentFingerprint(bytes);
    const existing = (await this.listFonts()).find((f) => f.fingerprint === fingerprint);
    if (existing) {
      return { deduplicated: true, font: existing };
    }

    const now = Date.now();
    const id = `font_${now}_${Math.random().toString(36).slice(2, 6)}`;
    const filePath = `fonts/${id}.${detected.format}`;
    await this.files.writeBytes(filePath, bytes, detected.mimeType);

    const record: UserFontRecord = {
      id,
      displayName: sanitizeFontDisplayName(fileName),
      fileName,
      format: detected.format,
      mimeType: detected.mimeType,
      filePath,
      byteSize: bytes.byteLength,
      fingerprint,
      createdAt: now,
    };
    await this.storage.put(FONTS_COL, id, record as unknown as Record<string, unknown>);
    return { deduplicated: false, font: record };
  }

  async readFontBytes(font: Pick<UserFontRecord, 'filePath'>): Promise<Uint8Array | null> {
    return this.files.readBytes(font.filePath);
  }

  async deleteFont(font: Pick<UserFontRecord, 'id' | 'filePath'>): Promise<void> {
    await this.storage.remove(FONTS_COL, font.id);
    await this.files.remove(font.filePath);
  }

  /** Per-book selected body font ID (`null` means follow original book font). */
  async getBookFontId(bookId: string): Promise<string | null> {
    const rec = await this.storage.get(BOOK_FONT_PREF_COL, bookId);
    const id = rec?.payload?.fontId;
    return typeof id === 'string' && id.trim() ? id : null;
  }

  async setBookFontId(bookId: string, fontId: string | null): Promise<void> {
    if (!fontId) {
      await this.storage.remove(BOOK_FONT_PREF_COL, bookId);
      return;
    }
    await this.storage.put(BOOK_FONT_PREF_COL, bookId, { bookId, fontId });
  }
}

// ============================================================================
// 2. Smooth Sub-Pixel Auto-Read Motion Cadence (Zero Stepped Jerks)
// ============================================================================

export interface AutoReadAccumulatorState {
  lastTimestampMs: number | null;
  remainderPx: number;
}

export function createAutoReadAccumulator(): AutoReadAccumulatorState {
  return { lastTimestampMs: null, remainderPx: 0 };
}

/**
 * Advances continuous vertical auto-scroll by elapsed frame time, retaining sub-pixel
 * remainders and discarding dropped frames (`dtMs > 100ms`) so the page never lurches.
 */
export function stepAutoReadScroll(
  state: AutoReadAccumulatorState,
  nowMs: number,
  speedPxPerSec: number,
  devicePixelRatio = 1,
): { nextState: AutoReadAccumulatorState; deltaPx: number; droppedFrame: boolean } {
  if (state.lastTimestampMs === null) {
    return {
      nextState: { lastTimestampMs: nowMs, remainderPx: state.remainderPx },
      deltaPx: 0,
      droppedFrame: false,
    };
  }

  const dtMs = nowMs - state.lastTimestampMs;
  if (dtMs <= 0) {
    return { nextState: state, deltaPx: 0, droppedFrame: false };
  }

  // Drop-frame guard: never play catch-up after backgrounding or frame stalls (> 100ms)
  if (dtMs > 100) {
    return {
      nextState: { lastTimestampMs: nowMs, remainderPx: 0 },
      deltaPx: 0,
      droppedFrame: true,
    };
  }

  const clampedSpeed = Math.max(8, Math.min(240, speedPxPerSec));
  const rawPx = state.remainderPx + (clampedSpeed * dtMs) / 1000;
  const scale = Math.max(1, devicePixelRatio);
  const quantStep = 1 / scale;
  const units = Math.floor(rawPx / quantStep);
  const deltaPx = units * quantStep;
  const remainderPx = rawPx - deltaPx;

  return {
    nextState: { lastTimestampMs: nowMs, remainderPx },
    deltaPx,
    droppedFrame: false,
  };
}

// ============================================================================
// 3. Natural Narration Phrase Slicer (Respects Decimals & Closing Quotes)
// ============================================================================

export interface NarrationPhrase {
  index: number;
  chapterIndex: number;
  text: string;
  charOffset: number;
}

const CLOSING_PUNCT = new Set(['”', '’', '」', '』', '》', '）', ')', '"', "'", '】', ']']);
const TERMINAL_PUNCT = new Set(['。', '！', '？', '!', '?', '…', '\n']);

/**
 * Splits prose into natural spoken phrases while avoiding false breaks on decimal numbers
 * (e.g. `3.14`) and keeping closing quotation marks attached to the sentence they close.
 */
export function splitNarrationPhrases(
  rawText: string,
  chapterIndex: number,
  softMaxChars = 160,
): NarrationPhrase[] {
  const text = rawText.replace(/\r\n/g, '\n');
  if (!text.trim()) return [];

  const phrases: NarrationPhrase[] = [];
  let start = 0;

  const pushSlice = (segStart: number, segEnd: number) => {
    const raw = text.slice(segStart, segEnd);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const leadWs = raw.length - raw.trimStart().length;
    phrases.push({
      index: phrases.length,
      chapterIndex,
      text: trimmed,
      charOffset: segStart + leadWs,
    });
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const isAsciiPeriodBreak =
      ch === '.' &&
      !(i > 0 && /\d/.test(text[i - 1]) && i + 1 < text.length && /\d/.test(text[i + 1]));

    const isEnd = TERMINAL_PUNCT.has(ch) || isAsciiPeriodBreak;
    if (isEnd) {
      let end = i + 1;
      // Consume consecutive terminal punctuation & closing quotes (e.g. `！？」`)
      while (end < text.length && (TERMINAL_PUNCT.has(text[end]) || CLOSING_PUNCT.has(text[end]))) {
        if (text[end] === '\n') break;
        end += 1;
      }
      pushSlice(start, end);
      start = end;
      i = end;
      continue;
    }

    // Soft split at clause comma/semicolon when phrase grows long
    if (
      i - start >= softMaxChars &&
      (ch === '，' || ch === '；' || ch === ',' || ch === ';')
    ) {
      pushSlice(start, i + 1);
      start = i + 1;
    }
    i += 1;
  }

  if (start < text.length) {
    pushSlice(start, text.length);
  }
  return phrases;
}
