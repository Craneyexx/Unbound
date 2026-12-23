import { describe, expect, it, vi } from 'vitest';
import { BookStore, type BookRecord, type CanonHandoff } from '@core/books/bookStore.js';
import type { FilePort, StoragePort, StorageRecord } from '@core/ports/index.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import {
  createDataBankDocument,
  DataBankStore,
  parseDataBankFile,
  parseDataBankTags,
  searchDataBankSnippets,
  serializeDataBankDocument,
  canonScopeLabel,
  distillBookExcerptToWorldBook,
  distillEpubBook,
  distillTxtBook,
  limitCanonToHandoff,
  parseCanonTxt,
  readTxtChapterPrefix,
} from '@core/theater/dataBankAndRecap.js';
import { buildSpoilerSafeTxtChunks } from '@core/theater/canonRecall.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';
import { readCanon, shelfOpening, txtOpening } from '@ui/tavern/readCanon.js';

const bytes = (text: string) => new TextEncoder().encode(text);

function ports() {
  const records = new Map<string, StorageRecord>();
  const texts = new Map<string, string>();
  const storage: StoragePort = {
    backendKind: 'memory',
    async init() {},
    async get(_, id) {
      return records.get(id) ?? null;
    },
    async list() {
      return Array.from(records.values());
    },
    async count() {
      return records.size;
    },
    async put(collection, id, payload) {
      const record = { collection, id, payload, updatedAt: Date.now() };
      records.set(id, record);
      return record;
    },
    async remove(_, id) {
      records.delete(id);
    },
  };
  const files: FilePort = {
    backendKind: 'memory',
    async init() {},
    async writeText(path, text) {
      texts.set(path, text);
      return { path, size: text.length, updatedAt: Date.now() };
    },
    async readText(path) {
      return texts.get(path) ?? null;
    },
    async writeBytes() {
      throw new Error('unexpected write');
    },
    async readBytes() {
      throw new Error('unexpected read');
    },
    async exists(path) {
      return texts.has(path);
    },
    async remove(path) {
      texts.delete(path);
    },
    async list() {
      return [];
    },
  };
  return { records, texts, files, storage, store: new DataBankStore(storage, files) };
}

describe('Stage 3 · DataBank file imports and private persistence', () => {
  it('retains markdown, whitespace and UTF-8, UTF-16 and GB18030 text as inert source', () => {
    const md = '# 夜港\r\n\r\n    {{user}} <script>不执行</script>\r\n';
    const note = parseDataBankFile('资料/潮声.MD', bytes('\uFEFF' + md));
    expect(note).toMatchObject({ title: '潮声', content: md, enabled: true, scope: 'global' });
    const le = parseDataBankFile('雾港.txt', new Uint8Array([0xff, 0xfe, 0x14, 0x82]));
    const be = parseDataBankFile('雾港.txt', new Uint8Array([0xfe, 0xff, 0x82, 0x14]));
    expect(le.content).toBe('舔');
    expect(be.content).toBe(le.content);
    expect(parseDataBankFile('旧纸.TXT', new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])).content).toBe(
      '中文',
    );
    expect(parseDataBankTags(' 夜港、临时 记号; 夜港，Lake\nlake')).toEqual([
      '夜港',
      '临时 记号',
      'Lake',
    ]);
  });

  it('rejects empty, binary and invalid JSON drafts without revealing source data', () => {
    expect(() => parseDataBankFile('a.txt', bytes(' \t\n'))).toThrow(/正文/);
    expect(() => parseDataBankFile('b.md', bytes('正文\0'))).toThrow(/正文/);
    expect(() => parseDataBankFile('c.json', bytes('{"word":"private text", broken'))).toThrow(
      /^资料 JSON 无法解析。请检查文件格式，或改用 TXT、Markdown。$/,
    );
    expect(() => parseDataBankFile('d.json', bytes('{"access_token":"example"}'))).toThrow(/正文/);
  });

  it('round-trips a new identity, original scope, nested extensions and disabled state without credentials', () => {
    const source = {
      id: 'foreign',
      title: '灯塔',
      content: '沿岸有雾。',
      scope: 'session',
      sessionId: 's',
      enabled: false,
      tags: ['航线'],
      custom: { weather: '雨', api_key: 'private-value' },
      segments: [{ authorization: 'private-value', format: 'md' }],
    };
    const note = parseDataBankFile('x.json', bytes(JSON.stringify(source)));
    const json = serializeDataBankDocument({ ...note, title: '灯塔与港口' });
    expect(note.id).not.toBe(source.id);
    expect(json).not.toContain('private-value');
    const copy = parseDataBankFile('y.json', bytes(json));
    expect(copy.id).not.toBe(note.id);
    expect(copy).toMatchObject({
      title: '灯塔与港口',
      content: source.content,
      scope: 'session',
      sessionId: 's',
      enabled: false,
      tags: ['航线'],
      custom: { weather: '雨' },
      segments: [{ format: 'md' }],
    });
  });

  it('reads old inline notes in place and moves edited bodies to the private file port', async () => {
    const { store, storage, files, records, texts } = ports();
    const old = { ...createDataBankDocument(), title: '旧稿', content: '海边。' };
    await storage.put('story_data_bank', old.id, old);
    expect(await store.listDocuments()).toEqual([old]);
    expect(texts.size).toBe(0);
    const content = 'a'.repeat(2 * 1024 * 1024 + 1) + '尾端。';
    const saved = await store.saveDocument({ ...old, content, tags: ['港口'] });
    const row = records.get(old.id)!.payload;
    expect(row.contentPath).toMatch(/^bank\/[a-z0-9_]+\.json$/);
    expect(row).not.toHaveProperty('content');
    expect(row).toMatchObject({ title: '旧稿', tags: ['港口'] });
    expect(await new DataBankStore(storage, files).listDocuments()).toEqual([saved]);
    await store.deleteDocument(old.id);
    expect(texts.size).toBe(0);
    expect(records.size).toBe(0);
  });

  it('never follows an imported storage path or reads beyond the private directory', async () => {
    const { store, records, files, texts } = ports();
    const read = vi.spyOn(files, 'readText');
    const input = {
      title: '手札',
      content: '鲸鸣。',
      contentPath: 'books/private.txt',
      fileKind: 'unbound.bank.document.v1',
      id: '../secret',
    };
    const note = parseDataBankFile('pilot.json', bytes(JSON.stringify(input)));
    const saved = await store.saveDocument(note);
    expect(await store.listDocuments()).toEqual([saved]);
    expect(read).not.toHaveBeenCalledWith(input.contentPath);
    texts.set('books/private.txt', '私人资料');
    records.get(saved.id)!.payload.contentPath = 'bank/../books/private.txt';
    expect(await store.listDocuments()).toMatchObject([{ enabled: false, unavailable: true }]);
    expect(read).toHaveBeenCalledTimes(1);
    await store.deleteDocument(saved.id);
    expect(texts.get('books/private.txt')).toBe('私人资料');
  });

  it('isolates a missing file and prevents a failed read from overwriting the original', async () => {
    const { store, records, texts } = ports();
    const first = await store.saveDocument(parseDataBankFile('残页.md', bytes('笔记甲')));
    const second = await store.saveDocument(parseDataBankFile('完好.txt', bytes('笔记乙')));
    const path = String(records.get(first.id)!.payload.contentPath);
    texts.delete(path);
    const list = await store.listDocuments();
    expect(list).toContainEqual(second);
    const missing = list.find((d) => d.id === first.id)!;
    expect(missing).toMatchObject({
      title: '残页',
      content: '',
      unavailable: true,
      enabled: false,
    });
    await expect(store.saveDocument({ ...missing, content: '替换' })).rejects.toThrow(/无法读取/);
    expect(records.get(first.id)!.payload.contentPath).toBe(path);
  });

  it('keeps the previous bytes when the file or metadata write fails and serves ordered overlapping reads', async () => {
    const { store, files, storage, texts } = ports();
    const first = await store.saveDocument(parseDataBankFile('星图.md', bytes('第一稿')));
    vi.spyOn(files, 'writeText').mockRejectedValueOnce(new Error('disk'));
    await expect(store.saveDocument({ ...first, content: '第二稿' })).rejects.toThrow('disk');
    vi.spyOn(storage, 'put').mockRejectedValueOnce(new Error('sqlite'));
    await expect(store.saveDocument({ ...first, content: '第三稿' })).rejects.toThrow('sqlite');
    expect(await store.listDocuments()).toEqual([first]);
    expect(texts.size).toBe(1);
    const replacement = store.saveDocument({ ...first, content: '第四稿' });
    const middle = store.listDocuments();
    const final = store.saveDocument({ ...first, content: '第五稿' });
    expect(await middle).toEqual([await replacement]);
    expect(await store.listDocuments()).toEqual([await final]);
    expect(texts.size).toBe(1);
  });

  it('cleans a partial file but keeps a confirmed replacement if the bridge loses its reply', async () => {
    const { store, files, storage, texts } = ports();
    const first = await store.saveDocument(parseDataBankFile('航路.txt', bytes('第一稿')));
    vi.spyOn(files, 'writeText').mockImplementationOnce(async (path) => {
      texts.set(path, 'incomplete');
      throw new Error('disk full');
    });
    await expect(store.saveDocument({ ...first, content: '第二稿' })).rejects.toThrow('disk full');
    expect(await store.listDocuments()).toEqual([first]);
    expect(texts.size).toBe(1);
    const write = storage.put.bind(storage);
    vi.spyOn(storage, 'put').mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new Error('lost reply');
    });
    const saved = await store.saveDocument({ ...first, content: '第三稿' });
    expect(await store.listDocuments()).toEqual([saved]);
    expect(texts.size).toBe(1);
    expect(saved.content).toBe('第三稿');
  });
});

describe('Stage 3 · original-text distillation stops at witnessed progress', () => {
  const text =
    '第一章 雾港\r\n  甲板上有灯。\r\n\r\n  暮色降临。🧭旧钟同章未读。\r\n第二章 海潮\r\n下一章未读。';
  function book(): BookRecord {
    return {
      id: 'book',
      title: '归帆',
      author: '',
      format: 'txt',
      fileName: '归帆.txt',
      filePath: 'books/book.txt',
      fileSize: bytes(text).length,
      chapterCount: 2,
      createdAt: 1,
      progress: {
        chapterIndex: 0,
        chapterTitle: '第一章 雾港',
        fraction: 0.5,
        scrollRatio: 0.95,
        updatedAt: 2,
        readAnchor: {
          format: 'txt',
          chapterIndex: 0,
          paragraphIndex: 1,
          offset: '暮色降临。'.length,
          textLength: '暮色降临。🧭旧钟同章未读。'.length,
        },
      },
    };
  }

  it('uses the rendered paragraph and character offset even with CRLF, indentation and preloaded chapters', () => {
    const source = book();
    const original = JSON.stringify(source);
    const result = distillTxtBook(source, bytes(text));
    expect(result.entries[0].content).toContain('暮色降临。');
    expect(result.raw.distillScope).toBe(canonScopeLabel(source));
    expect(JSON.stringify(result)).not.toMatch(/未读。|🧭|旧钟/);
    expect(JSON.stringify(source)).toBe(original);
    source.progress.readAnchor!.offset++;
    expect(distillTxtBook(source, bytes(text)).entries[0].content.endsWith('暮色降临。')).toBe(
      true,
    );
  });

  it('cuts the original at an exact UTF-16 position before indexing or choosing the opening', async () => {
    const source = book();
    const parsed = parseCanonTxt(bytes('\uFEFF' + text), 'utf-8-bom');
    const { files, storage } = ports();
    const books = new BookStore(storage, files);
    vi.spyOn(files, 'readBytes').mockResolvedValue(bytes(text));
    const expected = '甲板上有灯。\n暮色降临。';
    expect(txtOpening(parsed, 0, source.progress.readAnchor)).toBe(expected);
    expect(await shelfOpening(source, books)).toBe(expected);
    const chunks = buildSpoilerSafeTxtChunks(parsed, source.progress);
    expect(chunks.map((c) => c.text).join('\n')).toBe(expected);
    const anchor = source.progress.readAnchor!;
    expect(readTxtChapterPrefix(parsed, 0, { ...anchor, offset: anchor.offset + 1 })).toBe(
      expected,
    );
    for (const invalid of [
      { ...anchor, offset: -1 },
      { ...anchor, textLength: 1 },
      { ...anchor, chapterIndex: 1 },
    ]) {
      expect(
        buildSpoilerSafeTxtChunks(parsed, { ...source.progress, readAnchor: invalid }),
      ).toEqual([]);
      expect(txtOpening(parsed, 0, invalid)).toBe('');
    }
  });

  it('keeps the visible first-screen fallback separate from completed progress on shelf and in distillation', async () => {
    const source = book();
    const openingAnchor = source.progress.readAnchor;
    source.progress.readAnchor = null;
    const parsed = parseCanonTxt(bytes(text));
    const { files, storage } = ports();
    const books = new BookStore(storage, files);
    const read = vi.spyOn(files, 'readBytes').mockResolvedValue(bytes(text));
    expect(await shelfOpening(source, books)).toBe('');
    expect(read).not.toHaveBeenCalled();
    expect(buildSpoilerSafeTxtChunks(parsed, source.progress)).toEqual([]);
    expect(buildSpoilerSafeTxtChunks(parsed, { ...source.progress, openingAnchor })[0].text).toBe(
      '甲板上有灯。\n暮色降临。',
    );
    expect(() => distillTxtBook(source, bytes(text))).toThrow(/已读正文/);
    source.progress.chapterIndex = 1;
    const prior = await shelfOpening(source, books);
    expect(prior).toContain('甲板上有灯。');
    expect(prior).not.toContain('下一章未读');
    expect(
      buildSpoilerSafeTxtChunks(parsed, source.progress).every(
        ({ chapterIndex }) => chapterIndex === 0,
      ),
    ).toBe(true);
  });

  it('does not treat a whole-container fraction or a stale text marker as a read chapter', () => {
    const source = book();
    source.progress.readAnchor!.textLength++;
    expect(() => distillTxtBook(source, bytes(text))).toThrow(/已读正文/);
    source.progress.readAnchor = null;
    source.progress.fraction = 1;
    expect(() => distillTxtBook(source, bytes(text))).toThrow(/已读正文/);
    source.progress.chapterIndex = 1;
    source.progress.chapterTitle = '第二章 海潮';
    const result = distillTxtBook(source, bytes(text));
    expect(result.raw.distillScope).toContain('之前的完整章节');
    expect(result.entries[0].content).toContain('暮色降临。🧭旧钟');
    expect(JSON.stringify(result)).not.toContain('下一章未读');
  });

  it('requests only completed EPUB sections and passes the current anchor exclusively to the partial reader', async () => {
    const source = book();
    source.format = 'epub';
    source.chapterCount = 4;
    source.progress.chapterIndex = 2;
    source.progress.chapterTitle = '第三章';
    source.progress.readAnchor = {
      format: 'epub',
      chapterIndex: 2,
      path: [3, 0],
      offset: 2,
      textLength: 20,
    };
    const complete = vi.fn(async (index: number) => (index < 2 ? '已读的篇幅。' : '未读的篇幅。'));
    const partial = vi.fn(async () => '旧钟');
    const result = await distillEpubBook(source, complete, partial);
    expect(complete.mock.calls).toEqual([[0], [1]]);
    expect(partial).toHaveBeenCalledWith(2, source.progress.readAnchor);
    expect(result.entries[0].content).toContain('旧钟');
    expect(JSON.stringify(result)).not.toContain('未读的篇幅');
    source.progress.readAnchor = null;
    const fallback = await distillEpubBook(source, complete, partial);
    expect(partial).toHaveBeenCalledTimes(1);
    expect(fallback.raw.distillScope).toContain('之前的完整章节');
    expect(fallback.entries[0].content).toContain('已读的篇幅');
  });

  it('limits theater distillation to the earlier of the handoff and the live shelf without trusting opening text', async () => {
    const { files, storage } = ports();
    const books = new BookStore(storage, files);
    const source = book();
    source.encoding = 'utf-8';
    await storage.put('books', source.id, { ...source });
    vi.spyOn(files, 'readBytes').mockResolvedValue(bytes(text));
    const fixed: CanonHandoff = {
      bookId: source.id,
      bookTitle: source.title,
      author: source.author,
      encoding: source.encoding,
      ...source.progress,
      excerpt: '旧开场带有未读秘密。',
    };
    await books.updateProgress(source.id, { chapterIndex: 1, chapterTitle: '第二章 海潮' });
    expect((await readCanon(source, books)).entries[0].content).toContain('旧钟');
    const result = await readCanon(source, books, fixed);
    expect(result.entries[0].content).toContain('暮色降临。');
    expect(JSON.stringify(result)).not.toMatch(/未读秘密|旧钟|下一章未读/);
    await books.updateProgress(source.id, {
      ...source.progress,
      readAnchor: { ...source.progress.readAnchor!, offset: 2 },
    });
    expect((await readCanon(source, books, fixed)).entries[0].content.endsWith('暮色')).toBe(true);
    expect((await books.getBook(source.id))?.progress.readAnchor?.offset).toBe(2);
    await expect(readCanon(source, books, { ...fixed, readAnchor: undefined })).rejects.toThrow(
      /重新入戏/,
    );
    await expect(readCanon(source, books, { ...fixed, bookId: 'other' })).rejects.toThrow(/不一致/);
    await expect(readCanon(source, books, { ...fixed, encoding: 'gb18030' })).rejects.toThrow(
      /不一致/,
    );
  });

  it('compares EPUB text positions by numeric document order and never widens missing markers', () => {
    const source = book();
    source.format = 'epub';
    const here = {
      format: 'epub' as const,
      chapterIndex: 0,
      path: [12, 0],
      offset: 6,
      textLength: 16,
    };
    source.progress.readAnchor = here;
    const fixed: CanonHandoff = {
      bookId: source.id,
      bookTitle: source.title,
      author: source.author,
      ...source.progress,
      excerpt: '旧摘录。',
      readAnchor: { ...here, path: [4, 1] },
    };
    expect(limitCanonToHandoff(source, fixed).progress.readAnchor).toEqual(fixed.readAnchor);
    fixed.readAnchor = { ...here, path: [20, 1] };
    expect(limitCanonToHandoff(source, fixed).progress.readAnchor).toEqual(here);
    fixed.readAnchor = { ...here, offset: 3 };
    expect(limitCanonToHandoff(source, fixed).progress.readAnchor?.offset).toBe(3);
    fixed.readAnchor = { ...here, textLength: 10 };
    expect(limitCanonToHandoff(source, fixed).progress.readAnchor).toBeNull();
    fixed.readAnchor = undefined;
    expect(limitCanonToHandoff(source, fixed).progress.readAnchor).toBeNull();
    fixed.chapterIndex = 1;
    expect(limitCanonToHandoff(source, fixed).progress.readAnchor).toEqual(here);
  });

  it('keeps long marked names, short evidence, every selected passage and more than eight candidates', () => {
    const names = Array.from({ length: 14 }, (_, i) => '港口水位观测站' + i);
    const result = distillBookExcerptToWorldBook({
      bookTitle: '海边',
      chapterTitle: '第一章',
      excerpt:
        names.map((name) => '【' + name + '】亮。').join('') +
        '【港口水位观测站0】熄。\n【港口水位观测站0】再亮。',
    });
    const keys = new Set(result.entries.flatMap((e) => e.keys));
    expect(names.every((name) => keys.has(name))).toBe(true);
    expect(result.entries.slice(1).some((e) => e.content.includes('再亮。'))).toBe(true);
  });

  it('invalidates stale anchors on navigation and decoding changes while keeping the reading position', async () => {
    const { storage, files } = ports();
    const source = book();
    const books = new BookStore(storage, files);
    await storage.put('books', source.id, { ...source });
    await books.updateProgress(source.id, {
      chapterIndex: 1,
      chapterTitle: '第二章 海潮',
      scrollRatio: 0,
    });
    expect((await books.getBook(source.id))?.progress).toMatchObject({
      chapterIndex: 1,
      readAnchor: null,
    });
    await books.updateProgress(source.id, source.progress);
    await books.updateMetadata(source.id, { encoding: 'gb18030' });
    expect((await books.getBook(source.id))?.progress).toMatchObject({
      chapterIndex: 0,
      scrollRatio: 0.95,
      readAnchor: null,
    });
  });
});

describe('Stage 3 · DataBank retrieval and actual prompt', () => {
  const note = parseDataBankFile(
    '旧港.txt',
    bytes('引言。\r\n\r\n鲸歌响起。\r\n \t\r\n鲸歌传来。\r\n\r\n无关段落。\r\n\r\n鲸歌还在继续。'),
  );
  it('keeps all matching paragraphs, exact source endings, tag references and multilingual keywords', () => {
    const tagged = { ...note, tags: ['航行', 'Polar Star'] };
    expect(searchDataBankSnippets([tagged], '鲸歌', null).map((h) => h.paragraphIndex)).toEqual([
      1, 2, 4,
    ]);
    expect(searchDataBankSnippets([tagged], '航行', null)).toMatchObject([
      { paragraphIndex: 0, excerpt: '引言。', matchedTerms: ['航行'] },
    ]);
    expect(searchDataBankSnippets([tagged], 'star!', null)).toHaveLength(1);
    expect(searchDataBankSnippets([tagged], 'STA', null)).toEqual([]);
    expect(searchDataBankSnippets([tagged], '！🕯️...', null)).toEqual([]);
    expect(
      searchDataBankSnippets([{ ...note, content: '𠀀城的灯' }], '𠀀城', null)[0].matchedTerms,
    ).toEqual(['𠀀城']);
  });

  it('never matches an unbound session with a missing session id, a disabled document or a different branch', async () => {
    const { store } = ports();
    const missing = { ...note, scope: 'session' as const, sessionId: null };
    await expect(store.saveDocument(missing)).rejects.toThrow(/所属的会话/);
    expect(searchDataBankSnippets([missing], '鲸歌', null)).toEqual([]);
    expect(searchDataBankSnippets([{ ...missing, sessionId: 'a' }], '鲸歌', 'b')).toEqual([]);
    expect(searchDataBankSnippets([{ ...note, enabled: false }], '鲸歌', 'b')).toEqual([]);
  });

  it('injects the same results the preview reports, including more than three matches and no macro evaluation', () => {
    const docs = [
      note,
      {
        ...note,
        id: 'other',
        content: '鲸歌与{{user}}。',
        sessionId: 'a',
        scope: 'session' as const,
      },
    ];
    const input = {
      history: [
        {
          id: 'u1',
          role: 'user' as const,
          name: '游客',
          content: '鲸歌',
          swipes: ['鲸歌'],
          swipeIndex: 0,
          createdAt: 1,
        },
      ],
      userName: '游客',
      characterName: '旅人',
      preset: DEFAULT_UNBOUND_PRESET,
      localVars: {},
      globalVars: {},
      sessionId: 'a',
      worldBooks: [],
      regexScripts: [],
      dataBankDocs: docs,
    };
    const preview = searchDataBankSnippets(docs, input.history[0].content, input.sessionId);
    const enhanced = assembleTheaterPrompt(input);
    expect(preview).toHaveLength(4);
    expect(enhanced.dataBankHits).toEqual(preview);
    const prompt = enhanced.messages.map((m) => m.content).join('\n');
    expect(prompt).toContain('鲸歌与{{user}}。');
    expect(prompt).not.toContain('无关段落。');
    expect(assembleTheaterPrompt({ ...input, pureTavernMode: true }).dataBankHits).toHaveLength(0);
  });
});
