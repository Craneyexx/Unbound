import { describe, expect, it } from 'vitest';
import {
  createAutoReadAccumulator,
  detectVerifiedFontFormat,
  sanitizeFontDisplayName,
  splitNarrationPhrases,
  stepAutoReadScroll,
  UserFontStore,
} from '@core/books/readerExtras.js';
import type { FileEntryMeta, FilePort, StoragePort, StorageRecord } from '@core/ports/index.js';
import { createCastDossier } from '@core/theater/castDossier.js';
import {
  formatFocusedSpeakerPromptBlock,
  getPresentCastMembers,
  pickNextGroupSpeakerId,
} from '@core/theater/groupTheater.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';

function createMemoryPorts(): { storage: StoragePort; files: FilePort } {
  const store = new Map<string, Map<string, StorageRecord>>();
  const blobs = new Map<string, Uint8Array>();

  const storage: StoragePort = {
    backendKind: 'memory',
    async init() {},
    async get(col, id) {
      return store.get(col)?.get(id) ?? null;
    },
    async put(col, id, payload) {
      if (!store.has(col)) store.set(col, new Map());
      const rec: StorageRecord = { id, collection: col, payload, updatedAt: Date.now() };
      store.get(col)!.set(id, rec);
      return rec;
    },
    async remove(col, id) {
      store.get(col)?.delete(id);
    },
    async list(col) {
      return Array.from(store.get(col)?.values() ?? []);
    },
    async count(col) {
      return store.get(col)?.size ?? 0;
    },
  };

  const files: FilePort = {
    backendKind: 'memory',
    async init() {},
    async writeBytes(path, bytes, mimeType) {
      blobs.set(path, new Uint8Array(bytes));
      const meta: FileEntryMeta = {
        path,
        size: bytes.byteLength,
        updatedAt: Date.now(),
        mimeType,
      };
      return meta;
    },
    async readBytes(path) {
      return blobs.get(path) ?? null;
    },
    async writeText(path, text, mimeType) {
      const encoded = new TextEncoder().encode(text);
      blobs.set(path, encoded);
      return { path, size: encoded.byteLength, updatedAt: Date.now(), mimeType };
    },
    async readText(path) {
      const raw = blobs.get(path);
      return raw ? new TextDecoder().decode(raw) : null;
    },
    async remove(path) {
      blobs.delete(path);
    },
    async exists(path) {
      return blobs.has(path);
    },
    async list(prefix = '') {
      return Array.from(blobs.entries())
        .filter(([p]) => p.startsWith(prefix))
        .map(([p, b]) => ({ path: p, size: b.byteLength, updatedAt: Date.now() }));
    },
  };

  return { storage, files };
}

function makeFakeFontBytes(magic: [number, number, number, number], salt = 1): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes[0] = magic[0];
  bytes[1] = magic[1];
  bytes[2] = magic[2];
  bytes[3] = magic[3];
  bytes[4] = salt;
  return bytes;
}

describe('M3 Deep Polish: UserFontStore & Magic-Byte Validation', () => {
  it('validates TTF, OTF, WOFF, WOFF2 magic bytes and rejects invalid files', () => {
    expect(detectVerifiedFontFormat(makeFakeFontBytes([0x00, 0x01, 0x00, 0x00]))?.format).toBe('ttf');
    expect(detectVerifiedFontFormat(makeFakeFontBytes([0x4f, 0x54, 0x54, 0x4f]))?.format).toBe('otf');
    expect(detectVerifiedFontFormat(makeFakeFontBytes([0x77, 0x4f, 0x46, 0x46]))?.format).toBe('woff');
    expect(detectVerifiedFontFormat(makeFakeFontBytes([0x77, 0x4f, 0x46, 0x32]))?.format).toBe('woff2');
    expect(detectVerifiedFontFormat(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(sanitizeFontDisplayName('LXGW_WenKai-Regular.ttf')).toBe('LXGW WenKai Regular');
  });

  it('deduplicates identical fonts and stores independent per-book preferences', async () => {
    const { storage, files } = createMemoryPorts();
    const fontStore = new UserFontStore(storage, files);

    const ttfA = makeFakeFontBytes([0x00, 0x01, 0x00, 0x00], 7);
    const first = await fontStore.importFont('霞鹜文楷.ttf', ttfA);
    expect(first.deduplicated).toBe(false);
    expect(first.font.displayName).toBe('霞鹜文楷');

    const dup = await fontStore.importFont('霞鹜文楷-副本.ttf', ttfA);
    expect(dup.deduplicated).toBe(true);
    expect(dup.font.id).toBe(first.font.id);
    expect((await fontStore.listFonts()).length).toBe(1);

    await fontStore.setBookFontId('book_a', first.font.id);
    expect(await fontStore.getBookFontId('book_a')).toBe(first.font.id);
    expect(await fontStore.getBookFontId('book_b')).toBeNull();

    await fontStore.setBookFontId('book_a', null);
    expect(await fontStore.getBookFontId('book_a')).toBeNull();

    await fontStore.deleteFont(first.font);
    expect((await fontStore.listFonts()).length).toBe(0);
    expect(await fontStore.readFontBytes(first.font)).toBeNull();
  });

  it('rejects non-font bytes cleanly without writing files', async () => {
    const { storage, files } = createMemoryPorts();
    const fontStore = new UserFontStore(storage, files);
    await expect(
      fontStore.importFont('not-a-font.ttf', new TextEncoder().encode('hello world not a font')),
    ).rejects.toThrow(/魔数校验/);
    expect((await fontStore.listFonts()).length).toBe(0);
  });
});

describe('M3 Deep Polish: Smooth Sub-Pixel Auto-Read & Natural TTS Slicer', () => {
  it('accumulates sub-pixel scroll smoothly and discards dropped frames > 100ms', () => {
    let state = createAutoReadAccumulator();
    const t0 = stepAutoReadScroll(state, 1000, 30, 1);
    expect(t0.deltaPx).toBe(0);
    expect(t0.droppedFrame).toBe(false);
    state = t0.nextState;

    // 16ms at 30px/s = 0.48px -> 0px moved, remainder retained
    const t1 = stepAutoReadScroll(state, 1016, 30, 1);
    expect(t1.deltaPx).toBe(0);
    expect(t1.nextState.remainderPx).toBeCloseTo(0.48, 2);
    state = t1.nextState;

    // Next 20ms at 30px/s = 0.60px -> total 1.08px -> moves 1px, keeps 0.08px
    const t2 = stepAutoReadScroll(state, 1036, 30, 1);
    expect(t2.deltaPx).toBe(1);
    expect(t2.nextState.remainderPx).toBeCloseTo(0.08, 2);
    state = t2.nextState;

    // Background pause / stall (250ms > 100ms) -> droppedFrame=true, zero jump
    const stall = stepAutoReadScroll(state, 1286, 30, 1);
    expect(stall.droppedFrame).toBe(true);
    expect(stall.deltaPx).toBe(0);
    expect(stall.nextState.remainderPx).toBe(0);
  });

  it('splits narration phrases naturally without breaking decimal numbers or detaching closing quotes', () => {
    const sample = '仪器显示读数为 3.14 毫西弗。沈青崖轻声说：“别回头！”随后迈步走入雾中。';
    const phrases = splitNarrationPhrases(sample, 2);
    expect(phrases.length).toBe(3);
    expect(phrases[0].text).toBe('仪器显示读数为 3.14 毫西弗。');
    expect(phrases[1].text).toBe('沈青崖轻声说：“别回头！”');
    expect(phrases[2].text).toBe('随后迈步走入雾中。');
    expect(phrases.every((p) => p.chapterIndex === 2)).toBe(true);
  });
});

describe('M3 Deep Polish: Multi-Cast Group Theater Routing', () => {
  it('cycles only present living cast members and injects focused speaker prompt (bypassed in pureTavernMode)', () => {
    const a = createCastDossier({
      name: '沈青崖',
      roleTag: '剑客',
      appearance: { hair: '黑发高马尾', outfit: '藏青长衫', locked: true },
    });
    const b = createCastDossier({
      name: '陆九渊',
      roleTag: '账房',
      appearance: { outfit: '灰布棉袍', locked: true },
    });
    const away = { ...createCastDossier({ name: '离线路人' }), presence: 'away' as const };
    const cast = [a, b, away];

    expect(getPresentCastMembers(cast).map((c) => c.name)).toEqual(['沈青崖', '陆九渊']);

    const first = pickNextGroupSpeakerId(cast, null);
    expect(first).toBe(a.id);
    const second = pickNextGroupSpeakerId(cast, first);
    expect(second).toBe(b.id);
    const wrapped = pickNextGroupSpeakerId(cast, second);
    expect(wrapped).toBe(a.id);

    const block = formatFocusedSpeakerPromptBlock(cast, b.id);
    expect(block).toContain('陆九渊');
    expect(block).toContain('灰布棉袍');

    const assembledEnhanced = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      characterCard: null,
      canon: null,
      castDossiers: cast,
      activeSpeakerCastId: b.id,
      worldBooks: [],
      regexScripts: [],
      history: [{ id: 'u1', role: 'user', name: '你', content: '你怎么看？', swipes: ['你怎么看？'], swipeIndex: 0, createdAt: 1 }],
      userName: '你',
      characterName: '叙事者',
      persona: '',
      localVars: {},
      globalVars: {},
    });
    const joinedEnhanced = assembledEnhanced.messages.map((m) => m.content).join('\n');
    expect(joinedEnhanced).toContain('本轮指定主讲角色：陆九渊');

    const assembledPure = assembleTheaterPrompt({
      preset: DEFAULT_UNBOUND_PRESET,
      characterCard: null,
      canon: null,
      pureTavernMode: true,
      castDossiers: cast,
      activeSpeakerCastId: b.id,
      worldBooks: [],
      regexScripts: [],
      history: [{ id: 'u1', role: 'user', name: '你', content: '你怎么看？', swipes: ['你怎么看？'], swipeIndex: 0, createdAt: 1 }],
      userName: '你',
      characterName: '叙事者',
      persona: '',
      localVars: {},
      globalVars: {},
    });
    const joinedPure = assembledPure.messages.map((m) => m.content).join('\n');
    expect(joinedPure).not.toContain('本轮指定主讲角色');
  });
});
