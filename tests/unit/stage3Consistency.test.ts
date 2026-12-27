import { describe, expect, it, vi } from 'vitest';
import { buildOpenAIRequestBody } from '@core/ai/client.js';
import {
  exportUnboundArchiveJson,
  exportUnboundArchiveZip,
  parseOpenArchiveBytes,
} from '@core/archive/openArchive.js';
import type { BookReadAnchor, CanonHandoff } from '@core/books/bookStore.js';
import type { StoragePort, StorageRecord } from '@core/ports/index.js';
import { serializeChatJsonl } from '@core/tavern/chatJsonl.js';
import { expandTavernMacros } from '@core/tavern/macros.js';
import { dataBankHighlightRanges } from '@core/theater/dataBank.js';
import { parseTavernPresetJson, serializeTavernPresetJson } from '@core/tavern/preset.js';
import { parseQuickReplySetJson, serializeQuickReplySetJson } from '@core/tavern/quickReply.js';
import {
  normalizeRegexScript,
  applyRegexPipeline,
  serializeRegexScriptsJson,
} from '@core/tavern/regexPipeline.js';
import { stripConnectionCredentials } from '@core/tavern/sanitize.js';
import {
  parseWorldBookJson,
  parseWorldBookObject,
  serializeWorldBookJson,
} from '@core/tavern/worldBook.js';
import { distillBookExcerptToWorldBook, distillTxtBook } from '@core/theater/canonDistiller.js';
import { changeTurn, withEditedVariables } from '@core/theater/stageActions.js';
import {
  getWorldBookScopeMeta,
  TavernWorkspaceStore,
  usesWorldBook,
  type TheaterSession,
} from '@core/theater/sessionStore.js';
import {
  createDataBankDocument,
  DataBankStore,
  searchDataBankSnippets,
} from '@core/theater/dataBank.js';

function emptyArchive() {
  return {
    sessions: [],
    presets: [],
    characterCards: [],
    worldBooks: [],
    regexScripts: [],
    quickReplySets: [],
    globalVars: {},
  };
}

function readArchive(bytes: Uint8Array) {
  const parsed = parseOpenArchiveBytes(bytes);
  if (parsed.kind !== 'unbound-archive') throw new Error('未读回未完归档');
  return parsed.archive;
}

function session(): TheaterSession {
  return {
    id: 'save',
    title: '雾航',
    userName: '旅客',
    characterName: '船长',
    persona: '',
    presetId: 'p',
    characterCardId: 'c',
    enabledWorldBookIds: [],
    canon: null,
    messages: [],
    localVars: {},
    createdAt: 1,
    updatedAt: 1,
  };
}

function storage(): StoragePort {
  const rows = new Map<string, StorageRecord>();
  const key = (collection: string, id: string) => JSON.stringify([collection, id]);
  return {
    backendKind: 'memory',
    async init() {},
    async put(collection, id, payload) {
      const row = { collection, id, payload, updatedAt: Date.now() };
      rows.set(key(collection, id), row);
      return row;
    },
    async get(collection, id) {
      return rows.get(key(collection, id)) ?? null;
    },
    async remove(collection, id) {
      rows.delete(key(collection, id));
    },
    async list(collection) {
      return [...rows.values()].filter((row) => row.collection === collection).reverse();
    },
    async count(collection) {
      return (await this.list(collection)).length;
    },
  };
}

function opening(): TheaterSession {
  const variants: Record<string, string>[] = [
    { port: '江口', sky: '晴', ticket: '旧船票' },
    { port: '海湾', sky: '雨', map: '海图' },
  ];
  return {
    ...session(),
    messages: [
      {
        id: 'opening',
        role: 'assistant',
        name: '船长',
        createdAt: 1,
        swipes: ['江口起航', '海湾起航'],
        swipeIndex: 0,
        content: '江口起航',
        openingVariables: variants,
      },
    ],
    localVars: { ...variants[0], coins: '8' },
  };
}

describe('阶段 3 · 开场候选的变量归属', () => {
  it('并发保存变量时不回滚已经写入的正文，不丢失同一开场上的另一个手动标记', async () => {
    const store = new TavernWorkspaceStore(storage());
    const base = await store.saveSession(opening());
    const nextTurn = {
      id: 'new',
      role: 'user' as const,
      name: '旅客',
      content: '借桨',
      createdAt: 2,
      swipes: ['借桨'],
      swipeIndex: 0,
    };
    const edited = withEditedVariables(base, { ...base.localVars, sky: '雾' }, ['sky']);
    const editedAgain = withEditedVariables(base, { ...base.localVars, port: '南岸' }, ['port']);
    await Promise.all([
      store.saveSession({ ...base, messages: [...base.messages, nextTurn] }, base),
      store.saveSession(edited, base),
      store.saveSession(editedAgain, base),
    ]);
    const result = (await store.getSession(base.id))!;
    expect(result.messages[1]).toEqual(nextTurn);
    expect(new Set(result.messages[0].openingVariableOverrides)).toEqual(new Set(['sky', 'port']));
    expect(result.localVars).toMatchObject({ sky: '雾', port: '南岸' });
    expect(withEditedVariables(base, { ...base.localVars, coins: '12' }, ['coins']).messages).toBe(
      base.messages,
    );
  });
  it('只迁移开场管理的变量，手改正文不清空变量，追加和删除释放原开场的变量', () => {
    const first = opening();
    expect(changeTurn(first, 'opening', { swipe: 9 })).toBe(first);
    const second = changeTurn(first, 'opening', { swipe: 1 });
    expect(second.localVars).toEqual({ coins: '8', port: '海湾', sky: '雨', map: '海图' });
    expect(first).toEqual(opening());
    const edited = changeTurn(second, 'opening', { edit: '海湾返航' });
    expect(edited.localVars).toEqual(second.localVars);
    const added = changeTurn(edited, 'opening', { append: '另一路' });
    expect(added.localVars).toEqual({ coins: '8' });
    const back = changeTurn(added, 'opening', { swipe: 1 });
    expect(back.messages[0].content).toBe('海湾返航');
    expect(back.localVars).toEqual(second.localVars);
    const removed = changeTurn(
      { ...back, localVars: { ...back.localVars, map: '手绘地图' } },
      'opening',
      { delete: true },
    );
    expect(removed.localVars).toEqual({ coins: '8', map: '手绘地图' });
    expect(removed.messages).toEqual([]);
  });

  it('来回切换时，玩家手删的变量和恰好与另一候选相同的手改值都保持原样', () => {
    const original = opening();
    delete original.localVars.ticket;
    original.localVars.sky = '雨';
    const second = changeTurn(original, 'opening', { swipe: 1 });
    expect(second.localVars).toEqual({ coins: '8', port: '海湾', sky: '雨', map: '海图' });
    const jsonl = serializeChatJsonl({ ...second, variables: second.localVars });
    expect(jsonl).not.toContain('openingVariables');
    expect(jsonl).not.toContain('旧船票');
    const saved = readArchive(exportUnboundArchiveZip({ ...emptyArchive(), sessions: [second] }));
    const first = changeTurn(saved.sessions[0], 'opening', { swipe: 0 });
    expect(first.localVars).toEqual({ coins: '8', port: '江口', sky: '雨' });
  });

  it('变量编辑器把值改回原值后仍属玩家，重命名后原名不会在切换候选时复活', async () => {
    const store = new TavernWorkspaceStore(storage());
    const original = await store.saveSession(opening());
    const changed = withEditedVariables(original, { ...original.localVars, sky: '雾' }, ['sky']);
    const next: Record<string, string> = {
      ...changed.localVars,
      sky: '晴',
      pass: changed.localVars.ticket,
    };
    delete next.ticket;
    const renamed = withEditedVariables(changed, next, ['sky', 'ticket', 'pass']);
    await store.saveSession(renamed, original);
    const saved = await store.getSession(original.id);
    const second = changeTurn(saved!, 'opening', { swipe: 1 });
    expect(second.localVars).toEqual({
      coins: '8',
      port: '海湾',
      sky: '晴',
      pass: '旧船票',
      map: '海图',
    });
    const back = changeTurn(second, 'opening', { swipe: 0 });
    expect(back.localVars).toEqual(next);
    expect(serializeChatJsonl({ ...back, variables: back.localVars })).not.toContain(
      'openingVariableOverrides',
    );
  });
});

describe('阶段 3 · 剧场自动跟随蒸馏世界书', () => {
  const txt = (paragraphIndex: number, offset: number): BookReadAnchor => ({
    format: 'txt',
    chapterIndex: 2,
    paragraphIndex,
    offset,
    textLength: 30,
  });
  const epub = (path: number[], offset: number): BookReadAnchor => ({
    format: 'epub',
    chapterIndex: 2,
    path,
    offset,
    textLength: 30,
  });
  const canon: CanonHandoff = {
    bookId: 'a',
    bookTitle: '雾航',
    author: '佚名',
    chapterIndex: 2,
    chapterTitle: '起航',
    readAnchor: txt(3, 8),
    encoding: 'utf-8',
    fraction: 1,
    excerpt: '江口起航',
  };
  const text = new TextEncoder().encode(
    '第一章 晨雾\n起雾。\n第二章 候船\n登上甲板。\n第三章 起航\n江口。\n北港。\n海湾。\n' +
      '航'.repeat(8) +
      '风'.repeat(22),
  );
  const generated = distillTxtBook(
    {
      id: canon.bookId,
      title: canon.bookTitle,
      author: canon.author,
      encoding: canon.encoding,
      format: 'txt',
      fileName: '雾航.txt',
      filePath: 'books/a.txt',
      fileSize: text.length,
      chapterCount: 3,
      createdAt: 1,
      progress: {
        chapterIndex: canon.chapterIndex,
        chapterTitle: canon.chapterTitle,
        fraction: 0.9,
        scrollRatio: 0.9,
        updatedAt: 2,
        readAnchor: canon.readAnchor,
      },
    },
    text,
  );
  function book(changes: Partial<CanonHandoff> = {}) {
    const origin = generated.raw.unbound_origin as Partial<CanonHandoff>;
    return {
      ...generated,
      raw: { ...generated.raw, unbound_origin: { ...origin, ...changes } },
    };
  }

  it('跟随同书同编码的已读部分，老档缺锚点时只跟随已完成章节，不凭可见首屏或百分比推断', () => {
    const s = { ...session(), canon };
    const wb = parseWorldBookJson(serializeWorldBookJson(generated));
    expect(wb.entries[0].content.endsWith('航'.repeat(8))).toBe(true);
    expect(usesWorldBook(s, wb)).toBe(true);
    expect(usesWorldBook(s, distillBookExcerptToWorldBook(canon))).toBe(false);
    expect(usesWorldBook(s, book({ bookId: '同名另一本' }))).toBe(false);
    expect(usesWorldBook(s, book({ encoding: 'gb18030', chapterIndex: 1 }))).toBe(false);
    expect(usesWorldBook(s, book({ encoding: undefined }))).toBe(false);
    const old = { ...s, canon: { ...canon, readAnchor: undefined, openingAnchor: txt(10, 29) } };
    expect(usesWorldBook(old, wb)).toBe(false);
    expect(usesWorldBook(old, book({ readAnchor: null }))).toBe(true);
    expect(usesWorldBook(old, book({ chapterIndex: 1, readAnchor: undefined }))).toBe(true);
    expect(usesWorldBook(old, book({ chapterIndex: 3, readAnchor: null }))).toBe(false);
  });

  it('TXT 同段比较偏移，跨段比较段号；不接受异章、水位越界或长度不符的锚点', () => {
    const follows = (readAnchor: BookReadAnchor) =>
      usesWorldBook({ ...session(), canon }, book({ readAnchor }));
    expect(follows(txt(3, 7))).toBe(true);
    expect(follows(txt(3, 9))).toBe(false);
    expect(follows(txt(2, 30))).toBe(true);
    expect(follows(txt(4, 0))).toBe(false);
    expect(follows({ ...txt(2, 3), chapterIndex: 1 })).toBe(false);
    expect(follows(txt(2, 31))).toBe(false);
    expect(follows({ ...txt(3, 1), textLength: 29 })).toBe(false);
    expect(follows(epub([1], 1))).toBe(false);
  });

  it('EPUB 按数字路径和节点内偏移比较，父子路径无法证明同一段阅读进度', () => {
    const s = {
      ...session(),
      canon: { ...canon, encoding: undefined, readAnchor: epub([1, 10], 7) },
    };
    const follows = (path: number[], offset: number) =>
      usesWorldBook(s, book({ encoding: undefined, readAnchor: epub(path, offset) }));
    expect(follows([1, 2], 30)).toBe(true);
    expect(follows([1, 10], 7)).toBe(true);
    expect(follows([1, 10], 8)).toBe(false);
    expect(follows([1, 11], 0)).toBe(false);
    expect(follows([1], 0)).toBe(false);
  });

  it('老档已启用列表仍受原著和纯酒馆设置约束，只有明确手选才可越过自动过滤', () => {
    const wb = book();
    const old = { ...session(), canon, enabledWorldBookIds: [wb.id] };
    expect(usesWorldBook(old, wb)).toBe(true);
    expect(usesWorldBook({ ...old, enabledWorldBookIds: ['other'] }, wb)).toBe(false);
    expect(usesWorldBook({ ...old, pureTavernMode: true }, wb)).toBe(false);
    expect(usesWorldBook({ ...old, enableCanonRecall: false }, wb)).toBe(false);
    const pure = { ...old, pureTavernMode: true, canon: null };
    expect(usesWorldBook({ ...pure, worldBookPolicy: 'all' }, wb)).toBe(false);
    expect(usesWorldBook({ ...pure, worldBookPolicy: 'selected' }, wb)).toBe(true);
    expect(
      usesWorldBook({ ...pure, worldBookPolicy: 'all' }, parseWorldBookObject({ entries: [] })),
    ).toBe(true);
  });

  it('拆书世界书（unbound-world-deconstruction）仅在对应原著穿书局生效，不串入其他书、自由对话或纯酒馆', () => {
    const deconWb = parseWorldBookObject({
      id: 'wb_decon_book_a',
      name: '《神秘复苏》· 拆书世界书',
      entries: [],
      source: 'unbound-world-deconstruction',
      bookId: 'book_a',
      bookTitle: '神秘复苏',
    });
    expect(getWorldBookScopeMeta(deconWb)).toEqual({
      kind: 'canon-deconstruction',
      boundBookId: 'book_a',
      boundBookTitle: '神秘复苏',
    });

    const matchSession = { ...session(), pureTavernMode: false, canon: { ...canon, bookId: 'book_a', bookTitle: '神秘复苏' } };
    const otherBookSession = { ...session(), pureTavernMode: false, canon: { ...canon, bookId: 'book_b', bookTitle: '擒仙记' } };
    const freeSession = { ...session(), pureTavernMode: false, canon: null };
    const pureSession = { ...matchSession, pureTavernMode: true };

    expect(usesWorldBook(matchSession, deconWb)).toBe(true);
    expect(usesWorldBook(otherBookSession, deconWb)).toBe(false);
    expect(usesWorldBook(freeSession, deconWb)).toBe(false);
    expect(usesWorldBook(pureSession, deconWb)).toBe(false);

    // Ordinary global worldbooks still apply everywhere
    const globalWb = parseWorldBookObject({ id: 'wb_global', name: '通用文风', entries: [] });
    expect(getWorldBookScopeMeta(globalWb).kind).toBe('global');
    expect(usesWorldBook(otherBookSession, globalWb)).toBe(true);
    expect(usesWorldBook(freeSession, globalWb)).toBe(true);
    expect(usesWorldBook(pureSession, globalWb)).toBe(true);
  });
});

describe('阶段 3 · 凭据与未知扩展字段的分界', () => {
  it('服务商前后缀及带数字的驼峰凭据会移除，未知创作字段和原型同名字段原样往返', () => {
    const safe = {
      ai21_sampling: true,
      token_budget: 8192,
      max_tokens: 0,
      tokenizer: 'x',
      keys: ['雾'],
      key: '青铜',
      api_version: '2026',
      ['__proto__']: { 未来扩展: [1, false] },
    };
    const credentials = {
      apiKeyAI21: 'HIDDEN',
      api_key_openai: 'HIDDEN',
      Azure_OpenAI_API_KEY: 'HIDDEN',
      secretKeyDeepSeek: 'HIDDEN',
      api_token_sandbox: 'HIDDEN',
      bearerTokenOpenRouter: 'HIDDEN',
      authKey: 'HIDDEN',
      bearerToken: 'HIDDEN',
      geminiRefreshToken: 'HIDDEN',
      deepSeekClientSecret: 'HIDDEN',
    };
    const result = stripConnectionCredentials({ vendor: [{ ...safe, ...credentials }] });
    expect(result.value.vendor[0]).toEqual(safe);
    expect(Object.getPrototypeOf(result.value.vendor[0])).toBe(Object.prototype);
    expect(result.strippedKeys.sort()).toEqual(
      Object.keys(credentials)
        .map((k) => 'vendor[0].' + k)
        .sort(),
    );
  });

  it.each(['string', 'object'])(
    '预设 %s 自定义请求体在原稿、请求、预设和归档中均清理，不能覆盖会话消息',
    (kind) => {
      const raw = {
        model: '其他',
        messages: [],
        stream: false,
        temperature: 1.3,
        vendor: [{ apiKeyClaude: 'HIDDEN', options: { token_budget: 9 } }],
        api_key_custom: 'HIDDEN',
      };
      const preset = parseTavernPresetJson(
        JSON.stringify({
          custom_include_body: kind === 'string' ? JSON.stringify(raw) : raw,
          temperature: 0,
        }),
      );
      expect(JSON.stringify(preset)).not.toContain('HIDDEN');
      expect(preset.strippedCredentialKeys).toContain('custom_include_body.vendor[0].apiKeyClaude');
      const messages = [{ role: 'user' as const, content: '起航' }];
      const body = buildOpenAIRequestBody('当前模型', messages, preset.sampling, {
        ...preset.customIncludeBody,
        nested: { apiKeyGemini: 'HIDDEN', future: 7 },
      });
      expect(body).toEqual({
        model: '当前模型',
        messages,
        stream: true,
        temperature: 0,
        vendor: [{ options: { token_budget: 9 } }],
        nested: { future: 7 },
      });
      const json = serializeTavernPresetJson(preset);
      expect(json).not.toContain('HIDDEN');
      expect(typeof JSON.parse(json).custom_include_body).toBe(kind);
      expect(parseTavernPresetJson(json).customIncludeBody).toEqual(preset.customIncludeBody);
      expect(exportUnboundArchiveJson({ ...emptyArchive(), presets: [preset] })).not.toContain(
        'HIDDEN',
      );
    },
  );

  it('不执行未知请求语法，有连接字段时去掉整段，无凭据时逐字保留', () => {
    const raw = 'future: { schema: v4 }\n  token_budget: 4096';
    const load = (text: string) =>
      parseTavernPresetJson(JSON.stringify({ custom_include_body: text }));
    const safe = load(raw);
    expect(safe.customIncludeBody).toBeUndefined();
    expect(JSON.parse(serializeTavernPresetJson(safe)).custom_include_body).toBe(raw);
    const unsafe = load(raw + '\n  api_key_openrouter: HIDDEN');
    expect(unsafe.raw).not.toHaveProperty('custom_include_body');
    expect(unsafe.strippedCredentialKeys).toContain('custom_include_body');
  });
});

describe('阶段 3 · 旧单条快捷回复迁移', () => {
  it.each(['新导入', '旧存档'])(
    '%s 的单条回复修改后各旧别名同步，删除后归档和独立导出均不复活原文',
    (source) => {
      const raw = {
        id: 17,
        title: '旧标题',
        content: '旧回复',
        showLabel: true,
        extension: { tone: '静' },
      };
      const parsed = parseQuickReplySetJson(JSON.stringify(raw));
      expect(parsed.items[0]).toMatchObject({ message: '旧回复', label: '旧标题' });
      // Earlier workspaces stored a single reply itself as the set's raw object.
      const set =
        source === '新导入'
          ? parsed
          : { ...parsed, raw: { ...raw, label: '旧标题', message: '旧回复' } };
      const item = {
        ...set.items[0],
        label: '新标签',
        title: '新标题',
        message: '新回复',
        showLabel: false,
      };
      const edited = { ...set, items: [item] };
      const output = serializeQuickReplySetJson(edited);
      expect(output).not.toMatch(/旧回复|旧标题/);
      expect(JSON.parse(output).qrList).toMatchObject([
        {
          id: 17,
          label: '新标签',
          title: '新标题',
          content: '新回复',
          message: '新回复',
          showLabel: false,
          extension: { tone: '静' },
        },
      ]);
      const archive = exportUnboundArchiveJson({ ...emptyArchive(), quickReplySets: [edited] });
      expect(archive).not.toMatch(/旧回复|旧标题/);
      const removed = { ...edited, items: [] };
      const empty = serializeQuickReplySetJson(removed);
      expect(parseQuickReplySetJson(empty).items).toEqual([]);
      expect(empty).not.toMatch(/旧回复|旧标题|新回复|新标题/);
      expect(
        exportUnboundArchiveJson({ ...emptyArchive(), quickReplySets: [removed] }),
      ).not.toMatch(/旧回复|旧标题|新回复|新标题/);
    },
  );
});

describe('阶段 3 · 开放归档恢复', () => {
  it('ZIP 从实际执行顺序重建排序，反向读取后仍依次替换且独立正则导出不带本机排序字段', async () => {
    const source = new TavernWorkspaceStore(storage());
    const first = normalizeRegexScript(
      { findRegex: '/雾/g', replaceString: '已撤销', extension: { tone: '淡' } },
      'a',
    );
    const second = normalizeRegexScript({ findRegex: '/雨/g', replaceString: '晴' }, 'b');
    await source.saveRegexScript({ ...first, replaceString: '雨', workshopOrder: 9 });
    await source.saveRegexScript({ ...second, workshopOrder: 1 });
    await source.saveRegexOrder(['a', 'b']);
    const archive = readArchive(
      exportUnboundArchiveZip({ ...emptyArchive(), regexScripts: await source.listRegexScripts() }),
    );
    expect(archive.regexScripts.map((rule) => rule.workshopOrder)).toEqual([0, 1]);
    expect(archive.regexScripts[0].raw).toMatchObject({
      replaceString: '雨',
      extension: { tone: '淡' },
    });
    const target = new TavernWorkspaceStore(storage());
    for (const script of archive.regexScripts) await target.saveRegexScript(script);
    const restored = await target.listRegexScripts();
    expect(applyRegexPipeline('雾', restored, { mode: 'display', placement: 2 })).toBe('晴');
    expect(serializeRegexScriptsJson(restored)).not.toMatch(/已撤销|workshopOrder/);
  });

  it('恢复资料保留本机同编号异文、第三方扩展和原会话检索范围，重复导入不重复写入', async () => {
    const store = new DataBankStore(storage());
    const local = {
      ...createDataBankDocument(),
      title: '船票',
      content: '船票在信封里',
      extension: { edition: 1 },
    };
    await store.saveDocument(local);
    const fromArchive = { ...local, extension: { edition: 2, api_key_openai: 'HIDDEN' } };
    const scoped = {
      ...createDataBankDocument(),
      title: '航线',
      content: '船票只能在东岸使用',
      scope: 'session' as const,
      sessionId: 'save',
      tags: ['东岸'],
    };
    const disabled = {
      ...createDataBankDocument(),
      title: '旧票',
      content: '船票作废',
      enabled: false,
    };
    const archive = readArchive(
      exportUnboundArchiveZip({
        ...emptyArchive(),
        sessions: [session()],
        dataBankDocuments: [fromArchive, scoped, disabled],
      }),
    );
    expect(JSON.stringify(archive)).not.toContain('HIDDEN');
    const ids = new Set(archive.sessions.map((s) => s.id));
    const docs = archive.dataBankDocuments!;
    expect(await store.restoreDocuments(docs, ids)).toBe(3);
    expect(await store.restoreDocuments(docs, ids)).toBe(0);
    const saved = await store.listDocuments();
    expect(saved).toHaveLength(4);
    expect(saved.find((d) => d.id === local.id)?.extension).toEqual({ edition: 1 });
    expect(saved.find((d) => d.id !== local.id && d.title === local.title)?.extension).toEqual({
      edition: 2,
    });
    expect(searchDataBankSnippets(saved, '船票', 'save').map((hit) => hit.docId)).toContain(
      scoped.id,
    );
    const other = searchDataBankSnippets(saved, '船票', 'other').map((hit) => hit.docId);
    expect(other).toContain(local.id);
    expect(other).not.toContain(scoped.id);
    expect(other).not.toContain(disabled.id);
    await expect(store.restoreDocuments([{ ...local, unavailable: true }], ids)).rejects.toThrow(
      /资料/,
    );
    expect(await store.listDocuments()).toEqual(saved);
  });

  it('缺失来源会话时停用资料，重复恢复同一份归档不再产生多余副本', async () => {
    const store = new DataBankStore(storage());
    const doc = {
      ...createDataBankDocument(),
      title: '旅客',
      content: '海图',
      scope: 'session' as const,
      sessionId: 'lost',
    };
    expect(await store.restoreDocuments([doc], new Set())).toBe(1);
    expect(await store.listDocuments()).toMatchObject([
      { id: doc.id, scope: 'session', sessionId: 'lost', enabled: false },
    ]);
    expect(await store.restoreDocuments([doc], new Set())).toBe(0);
    expect(await store.listDocuments()).toHaveLength(1);
  });
});

describe('阶段 3 · 真实格式与边界', () => {
  it('旧快捷回复识别 mes 与开关，双格式同步编辑、移除、重排，保留扩展', async () => {
    const db = storage();
    const store = new TavernWorkspaceStore(db);
    const legacy = {
      name: '摆渡',
      quickReplyEnabled: false,
      selectedPreset: '摆渡',
      numberOfSlots: 3,
      quickReplySlots: [
        { mes: '/help', label: '指令', enabled: true, extra: { format: 'text', api_key: 'HIDE' } },
        { mes: '原文', label: '下船', enabled: false },
        { mes: '丢弃', label: '丢弃', enabled: true },
      ],
    };
    const first = parseQuickReplySetJson(JSON.stringify(legacy));
    expect(first.enabled).toBe(false);
    expect(first.items.map((i) => [i.message, i.showLabel])).toEqual([
      ['/help', true],
      ['原文', false],
      ['丢弃', true],
    ]);
    await db.put('tavern_quick_replies', first.id, { ...first, items: [], enabled: true });
    const recovered = (await store.listQuickReplySets())[0];
    expect(recovered.enabled).toBe(false);
    expect(recovered.items).toHaveLength(3);
    const saved = await store.saveQuickReplySet({
      ...recovered,
      enabled: true,
      items: [{ ...recovered.items[1], message: '渡口见', showLabel: true }, recovered.items[0]],
    });
    const json = serializeQuickReplySetJson(saved);
    expect(json).not.toMatch(/原文|丢弃|HIDE/);
    expect(JSON.parse(json)).toMatchObject({
      numberOfSlots: 2,
      quickReplyEnabled: true,
      quickReplySlots: [
        { mes: '渡口见', enabled: true },
        { mes: '/help', extra: { format: 'text' } },
      ],
    });
    expect(parseQuickReplySetJson(json).items.map((i) => i.message)).toEqual(['渡口见', '/help']);
    await store.saveQuickReplySet({ ...saved, items: [] });
    expect((await store.listQuickReplySets())[0].items).toEqual([]);
  });

  it('高亮按原文索引合并重叠词组，保留标点和扩展区汉字', () => {
    const text = '🪶𠀀南汀，PORT 与 PORTAL，𠀀南。';
    expect(
      dataBankHighlightRanges(text, ['𠀀南', '南汀', 'port']).map((r) =>
        text.slice(r.start, r.end),
      ),
    ).toEqual(['𠀀南汀', 'PORT', '𠀀南']);
  });

  it('按真实骰数展开，无法精确求值的宏保留原文', () => {
    let rolls = 0;
    const ctx = {
      charName: '',
      userName: '',
      localVars: {},
      globalVars: {},
      rng: () => {
        rolls++;
        return 0.5;
      },
    };
    expect(expandTavernMacros('{{roll::223d6-2}}', ctx)).toBe('890');
    expect(rolls).toBe(223);
    for (const input of [
      '{{roll::bad}}',
      '{{roll::9007199254740992d6}}',
      '{{roll::1d99999999999999999}}',
    ]) {
      expect(expandTavernMacros(input, ctx)).toBe(input);
    }
  });

  it('预览耗时超过一个长任务时保留宏原文，不以部分求和冒充完整结果', () => {
    const time = vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValue(1060);
    try {
      const input = '{{roll::1000000d6}}';
      expect(
        expandTavernMacros(input + '{{char}}', {
          charName: '陆',
          userName: '',
          localVars: {},
          globalVars: {},
          rng: () => 0,
        }),
      ).toEqual(input + '陆');
    } finally {
      time.mockRestore();
    }
  });

  it('导入同一份扩展属性顺序不同的资料不会复制笔记', async () => {
    const store = new DataBankStore(storage());
    const existing = {
      ...createDataBankDocument(),
      title: '信笺',
      content: '雾',
      extension: { a: 1, b: 2 },
    };
    await store.saveDocument(existing);
    const shuffled = Object.fromEntries(
      Object.entries({ ...existing, extension: { b: 2, a: 1 } }).reverse(),
    );
    expect(await store.restoreDocuments([shuffled as typeof existing], new Set())).toBe(0);
  });
});
