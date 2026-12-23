import { describe, expect, it } from 'vitest';
import { decodeTxtBytes, SUPPORTED_TXT_ENCODINGS } from '../../src/core/books/txtParser.js';
import { BookStore } from '../../src/core/books/bookStore.js';
import { BookBookmarkStore } from '../../src/core/books/readerSearchBookmarks.js';
import { UserFontStore } from '../../src/core/books/readerExtras.js';
import { ReadingTimeStore, computeReadingTimeSummary } from '../../src/core/books/readingTimeLedger.js';
import { suggestPeople } from '../../src/core/theater/peopleSuggestions.js';
import { fetchOpenAIEmbeddings } from '../../src/core/theater/dataBankAndRecap.js';
import { assembleWithRecall } from '../../src/core/theater/semanticRecall.js';
import { DEFAULT_UNBOUND_PRESET } from '../../src/core/tavern/preset.js';
import type { FilePort, StoragePort, StreamHttpPort, StreamHttpRequest } from '../../src/core/ports/index.js';
import type { ModelProfile } from '../../src/core/ai/modelProfiles.js';
import type { TheaterSession } from '../../src/core/theater/sessionStore.js';

function createMemoryPorts(): { storage: StoragePort; files: FilePort } {
  const tables = new Map<string, Map<string, Record<string, unknown>>>();
  const blobs = new Map<string, Uint8Array>();

  const storage: StoragePort = {
    async init() {},
    async put(col, id, payload) {
      let map = tables.get(col);
      if (!map) {
        map = new Map();
        tables.set(col, map);
      }
      const now = Date.now();
      map.set(id, structuredClone(payload));
      return { id, collection: col, payload: structuredClone(payload), updatedAt: now };
    },
    async get(col, id) {
      const payload = tables.get(col)?.get(id);
      return payload
        ? { id, collection: col, payload: structuredClone(payload), updatedAt: Date.now() }
        : null;
    },
    async list(col) {
      const map = tables.get(col);
      if (!map) return [];
      return Array.from(map.entries()).map(([id, payload]) => ({
        id,
        collection: col,
        payload: structuredClone(payload),
        updatedAt: Date.now(),
      }));
    },
    async remove(col, id) {
      tables.get(col)?.delete(id);
    },
    async count(col) {
      return tables.get(col)?.size ?? 0;
    },
    backendKind: 'web-indexeddb',
  };

  const files: FilePort = {
    backendKind: 'web-indexeddb',
    async init() {},
    async writeBytes(path, bytes, mimeType = 'application/octet-stream') {
      blobs.set(path, new Uint8Array(bytes));
      return { path, size: bytes.byteLength, mimeType, updatedAt: Date.now() };
    },
    async readBytes(path) {
      const found = blobs.get(path);
      return found ? new Uint8Array(found) : null;
    },
    async writeText(path, text) {
      const bytes = new TextEncoder().encode(text);
      blobs.set(path, bytes);
      return { path, size: bytes.byteLength, mimeType: 'text/plain', updatedAt: Date.now() };
    },
    async readText(path) {
      const found = blobs.get(path);
      return found ? new TextDecoder().decode(found) : null;
    },
    async remove(path) {
      blobs.delete(path);
    },
    async exists(path) {
      return blobs.has(path);
    },
    async list() {
      return [];
    },
  };

  return { storage, files };
}

describe('Batch B P1 stability & data integrity', () => {
  it('B3: batches >24 embedding inputs and reuses transport-scoped cache on repeat recall', async () => {
    const requests: StreamHttpRequest[] = [];
    const http: StreamHttpPort = {
      backendKind: 'web-dev-proxy',
      async startStream(req, callbacks) {
        requests.push(req);
        const parsed = JSON.parse(req.body ?? '{}') as { input: string[] };
        const data = parsed.input.map((text, index) => ({
          index,
          embedding: [text.includes('灯塔') ? 1 : 0.1, 0.5],
        }));
        callbacks.onOpen?.({ status: 200, headers: {} });
        callbacks.onChunk(JSON.stringify({ data }));
        callbacks.onDone?.();
        return {
          streamId: 's_' + requests.length,
          completed: Promise.resolve(),
          abort: async () => undefined,
        };
      },
    };

    const profile: ModelProfile = {
      id: 'emb_1',
      label: 'embed',
      provider: 'openai',
      purpose: 'embedding',
      baseUrl: 'https://vectors.invalid/v1',
      model: 'text-embedding-3-small',
      approvedCleartextBaseUrl: null,
      enabled: true,
      priority: 0,
      updatedAt: 1000,
    };

    const inputs = Array.from({ length: 30 }, (_, i) => `条目 ${i}`);
    const vecs = await fetchOpenAIEmbeddings({
      http,
      profile,
      apiKey: 'k',
      inputs,
      onSend: () => undefined,
      onHandle: () => undefined,
    });
    expect(vecs).toHaveLength(30);
    expect(requests).toHaveLength(2);
    expect(JSON.parse(requests[0].body!).input).toHaveLength(24);
    expect(JSON.parse(requests[1].body!).input).toHaveLength(6);

    requests.length = 0;
    const profileStore = {
      async listProfiles() {
        return [profile];
      },
      async getProfileApiKey() {
        return 'k';
      },
    };
    const promptInput = {
      preset: DEFAULT_UNBOUND_PRESET,
      dataBankDocs: [
        {
          id: 'doc1',
          title: '资料',
          content: '灯塔在雨夜亮起。\n\n石桥下流过寒水。',
          scope: 'global' as const,
          enabled: true,
          tags: [],
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      worldBooks: [],
      regexScripts: [],
      history: [
        {
          id: 'u1',
          role: 'user' as const,
          name: '你',
          content: '去看灯塔',
          swipes: ['去看灯塔'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
      userName: '你',
      characterName: '叙事者',
      persona: '',
      localVars: {},
      globalVars: {},
    };

    const first = await assembleWithRecall(promptInput, {
      http,
      profileStore,
      current: () => true,
    });
    expect(first?.retrieval?.mode).toBe('semantic');
    expect(first?.retrieval?.sent).toBe(true);
    expect(requests).toHaveLength(1);

    const second = await assembleWithRecall(promptInput, {
      http,
      profileStore,
      current: () => true,
    });
    expect(second?.retrieval?.mode).toBe('semantic');
    expect(second?.retrieval?.sent).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it('B4: unclosed quote in peopleSuggestions does not swallow following narrative', () => {
    const session: TheaterSession = {
      id: 'sess_q',
      title: '测试',
      userName: '你',
      characterName: '叙事者',
      persona: '',
      presetId: DEFAULT_UNBOUND_PRESET.id,
      characterCardId: null,
      enabledWorldBookIds: [],
      canon: null,
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          name: '叙事者',
          content: '窗外有人喊了一声：“别回头。\n沈青崖穿着青色长衫走进门来。',
          swipes: ['窗外有人喊了一声：“别回头。\n沈青崖穿着青色长衫走进门来。'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
      localVars: {},
      createdAt: 1,
      updatedAt: 1,
    };
    const suggestions = suggestPeople(session);
    expect(suggestions.some((s) => s.name === '沈青崖')).toBe(true);
  });

  it('B7: supports utf-16be and strips BOM on forced UTF-16LE/BE re-decode', () => {
    expect(SUPPORTED_TXT_ENCODINGS).toContain('utf-16be');
    // UTF-16BE BOM (FE FF) + "第" (0x7B2C) + "一" (0x4E00)
    const beBytes = new Uint8Array([0xfe, 0xff, 0x7b, 0x2c, 0x4e, 0x00]);
    const auto = decodeTxtBytes(beBytes);
    expect(auto.encoding).toBe('utf-16be');
    expect(auto.text).toBe('第一');

    const forced = decodeTxtBytes(beBytes, 'utf-16be');
    expect(forced.text).toBe('第一');
    expect(forced.text.startsWith('\uFEFF')).toBe(false);

    // UTF-16LE BOM (FF FE) + "第" (0x2C, 0x7B)
    const leBytes = new Uint8Array([0xff, 0xfe, 0x2c, 0x7b]);
    const forcedLe = decodeTxtBytes(leBytes, 'utf-16le');
    expect(forcedLe.text).toBe('第');
    expect(forcedLe.text.startsWith('\uFEFF')).toBe(false);
  });

  it('B7: serializes concurrent reading time writes and computes calendar-day streak', async () => {
    const { storage } = createMemoryPorts();
    const store = new ReadingTimeStore(storage);
    const now = new Date(2026, 5, 10, 12, 0, 0).getTime();
    await Promise.all([
      store.recordSeconds('b1', 20, now),
      store.recordSeconds('b1', 25, now),
      store.recordSeconds('b1', 15, now),
    ]);
    const data = await store.load();
    expect(data.totalSeconds).toBe(60);

    const summary = computeReadingTimeSummary(
      {
        totalSeconds: 120,
        byDay: { '2026-06-10': 60, '2026-06-09': 60 },
        byBook: { b1: 120 },
        updatedAt: now,
      },
      now,
    );
    expect(summary.streakDays).toBe(2);
  });

  it('B7: deleteBook cascades cleanup of bookmarks and book font prefs', async () => {
    const { storage, files } = createMemoryPorts();
    const bookStore = new BookStore(storage, files);
    const bookmarkStore = new BookBookmarkStore(storage);
    const fontStore = new UserFontStore(storage, files);

    const book = await bookStore.importBookFile('test.txt', new TextEncoder().encode('第一章\n内容'));
    await bookmarkStore.addBookmark({
      bookId: book.id,
      chapterIndex: 0,
      chapterTitle: '第一章',
      quoteAnchor: '内容',
      scrollRatio: 0.2,
    });
    await fontStore.setBookFontId(book.id, 'font_custom_1');

    expect(await bookmarkStore.listBookmarks(book.id)).toHaveLength(1);
    expect(await fontStore.getBookFontId(book.id)).toBe('font_custom_1');

    await bookStore.deleteBook(book.id);

    expect(await bookmarkStore.listBookmarks(book.id)).toHaveLength(0);
    expect(await fontStore.getBookFontId(book.id)).toBeNull();
  });
});
