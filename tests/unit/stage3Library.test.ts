import { describe, it, expect, vi } from 'vitest';
import type { StoragePort, StorageRecord, FilePort } from '@core/ports/index.js';
import {
  TavernWorkspaceStore,
  usesWorldBook,
  type TheaterSession,
} from '@core/theater/sessionStore.js';
import {
  parseCharacterCardBytes,
  parseCharacterCardJson,
  serializeCharacterCardV2,
  updateCardSource,
} from '@core/tavern/characterCard.js';
import { parseQuickReplySetJson, serializeQuickReplySetJson } from '@core/tavern/quickReply.js';
import { buildGeminiRequestBody, buildOpenAIRequestBody } from '@core/ai/client.js';
import { parseTavernPresetJson } from '@core/tavern/preset.js';
import { exportUnboundArchiveJson } from '@core/archive/openArchive.js';
import { normalizeRegexScript } from '@core/tavern/regexPipeline.js';
import { expandTavernMacros } from '@core/tavern/macros.js';

function pngChunk(key: string, body: string, international = false) {
  const type = international ? 'iTXt' : 'tEXt';
  const data = Buffer.concat([
    Buffer.from(key),
    Buffer.alloc(international ? 5 : 1),
    Buffer.from(body),
  ]);
  const length = Buffer.alloc(4);
  length.writeUint32BE(data.length);
  return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
}

function workspace() {
  const rows = new Map<string, StorageRecord>(),
    paths = new Map<string, string>();
  const put = vi.fn(async (collection: string, id: string, payload: Record<string, unknown>) => {
    const row = { collection, id, payload, updatedAt: Date.now() };
    rows.set(id, row);
    return row;
  });
  const records: StoragePort = {
    backendKind: 'memory',
    init: async () => {},
    put,
    get: async (_, id) => rows.get(id) ?? null,
    remove: async (_, id) => {
      rows.delete(id);
    },
    list: async (c) =>
      Array.from(rows.values())
        .filter((r) => r.collection === c)
        .reverse(),
    count: async () => rows.size,
  };
  const files = {
    writeText: async (path: string, data: string) => {
      paths.set(path, data);
      return { path, updatedAt: 1, size: data.length };
    },
    readText: async (path: string) => paths.get(path) ?? null,
    remove: async (path: string) => {
      paths.delete(path);
    },
  } as FilePort;
  return { store: new TavernWorkspaceStore(records, files), rows, paths, put };
}

describe('工坊卡库与跨端资源', () => {
  it.each(['v1', 'v2', 'v3'])('%s 设定、全长开场及未知内嵌字段随 V2 副本往返', (v) => {
    const data = {
      name: '拾音',
      description: '初版',
      first_mes: '窗口',
      alternate_greetings: ['风'.repeat(12000), '云'],
      extensions: {
        future: [true, 7],
        api_key: 'PRIVATE',
        regex_scripts: [{ findRegex: '/灯/g', vendor: 3 }],
      },
      character_book: { entries: [{ keys: ['桥'], content: '桥下', extensions: { mood: '雾' } }] },
    };
    const original = parseCharacterCardJson(
      JSON.stringify(v === 'v1' ? data : { spec: 'chara_card_' + v, data, other: 1 }),
    );
    const edited = updateCardSource({
      ...original,
      description: '修订',
      personality: '镇静',
      scenario: '河湾',
      mesExample: '“几更？”',
    });
    const json = serializeCharacterCardV2(edited);
    const copy = parseCharacterCardJson(json);
    expect(original.specVersion).toBe(v);
    expect(original.description).toBe('初版');
    expect(edited.specVersion).toBe(v);
    expect(copy).toMatchObject({
      description: '修订',
      specVersion: 'v2',
      alternateGreetings: data.alternate_greetings,
      scenario: '河湾',
      mesExample: '“几更？”',
    });
    expect(copy.embeddedRegexScripts[0].raw.vendor).toBe(3);
    expect(copy.embeddedWorldBook?.entries[0].raw.extensions).toMatchObject({ mood: '雾' });
    expect(JSON.parse(json).data.extensions.future).toEqual([true, 7]);
    if (v !== 'v1') expect(JSON.parse(json).other).toBe(1);
    expect(json).not.toContain('PRIVATE');
  });

  it('PNG 优先 ccv3，旧归档导出和入库的头像不再埋入未脱敏文本', () => {
    const data = JSON.stringify({
      spec: 'chara_card_v3',
      data: { name: '舟', api_key: 'PRIVATE' },
    });
    const image = Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      pngChunk('chara', '{"name":"旧版"}'),
      pngChunk('ccv3', Buffer.from(data).toString('base64'), true),
      Buffer.from('0000000049454e44ae426082', 'hex'),
    ]);
    const card = parseCharacterCardBytes('角色.png', image);
    expect(card.name).toBe('舟');
    const legacy = { ...card, avatarDataUrl: 'data:image/png;base64,' + image.toString('base64') };
    const archive = JSON.parse(
      exportUnboundArchiveJson({
        sessions: [],
        presets: [],
        characterCards: [legacy],
        worldBooks: [],
        regexScripts: [],
        quickReplySets: [],
        globalVars: {},
      }),
    );
    expect(archive.characterCards[0].avatarDataUrl).toBe(card.avatarDataUrl);
    expect(Buffer.from(card.avatarDataUrl!.split(',')[1], 'base64').length).toBe(20);
    expect(JSON.stringify(card)).not.toContain('PRIVATE');
  });

  it('快捷回复保留顺序、隐藏、空行和扩展，剥离连接字段', () => {
    const set = parseQuickReplySetJson(
      JSON.stringify({
        name: '动作',
        note: '保留',
        qrList: [
          { id: 4, label: '辨声', message: '上\n\n下', ext: { x: 7, accessToken: 'PRIVATE' } },
        ],
      }),
    );
    const json = serializeQuickReplySetJson({
      ...set,
      enabled: false,
      items: [{ ...set.items[0], showLabel: false }],
    });
    expect(JSON.parse(json)).toMatchObject({ note: '保留', qrList: [{ id: 4, ext: { x: 7 } }] });
    expect(json).not.toContain('PRIVATE');
    expect(parseQuickReplySetJson(json)).toMatchObject({
      enabled: false,
      items: [{ message: '上\n\n下', showLabel: false }],
    });
  });

  it('采样六项包含零值，字符串 custom_include_body 的连接信息不进入原稿或请求', () => {
    const p = parseTavernPresetJson(
      JSON.stringify({
        temperature: 0,
        top_k: 19,
        top_p: 0.83,
        presence_penalty: -0.25,
        frequency_penalty: 0,
        max_tokens: 1234,
        custom_include_body: JSON.stringify({ vendor: [{ api_key: 'PRIVATE', x: true }] }),
      }),
    );
    expect(JSON.stringify(p)).not.toContain('PRIVATE');
    expect(buildOpenAIRequestBody('local', [], p.sampling, p.customIncludeBody)).toMatchObject({
      temperature: 0,
      top_k: 19,
      top_p: 0.83,
      presence_penalty: -0.25,
      frequency_penalty: 0,
      max_tokens: 1234,
      vendor: [{ x: true }],
    });
    expect(buildGeminiRequestBody([], p.sampling).generationConfig).toMatchObject({
      temperature: 0,
      topK: 19,
      topP: 0.83,
      presencePenalty: -0.25,
      frequencyPenalty: 0,
      maxOutputTokens: 1234,
    });
  });

  it('文件与索引分离，写索引失败时保留旧卡，重试只清理本张卡的旧文件', async () => {
    const { store, paths, rows, put } = workspace();
    const card = parseCharacterCardJson(
      JSON.stringify({ name: '原稿', description: '远'.repeat(900000) }),
    );
    await store.saveCharacterCard(card);
    const old = rows.get(card.id)?.payload.workshopFile;
    expect(old).toMatch(/^workshop\/tavern_cards\//);
    put.mockRejectedValueOnce(new Error('index full'));
    await expect(store.saveCharacterCard({ ...card, name: '失败' })).rejects.toThrow('index full');
    expect(paths.size).toBe(1);
    expect((await store.listCharacterCards())[0]).toEqual(card);
    await store.saveCharacterCard({ ...card, name: '定稿' });
    expect(paths.has(String(old))).toBe(false);
    expect((await store.listCharacterCards())[0].name).toBe('定稿');
    await store.deleteCharacterCard(card.id);
    expect(paths.size).toBe(0);
  });

  it('导入扩展不能借用工坊存储路径', async () => {
    const { store, paths, rows } = workspace();
    const card = {
      ...parseCharacterCardJson('{}'),
      workshopFile: 'workshop/tavern_cards/other.json',
    };
    paths.set(card.workshopFile, '{}');
    await store.saveCharacterCard(card);
    expect(rows.get(card.id)?.payload.workshopFile).toBeUndefined();
    await store.deleteCharacterCard(card.id);
    expect(paths.size).toBe(1);
  });

  it('SQLite 已提交但应答丢失时，不删除刚写入的角色原件', async () => {
    const { store, paths, rows, put } = workspace();
    const card = {
      ...parseCharacterCardJson('{"name":"安宁"}'),
      avatarDataUrl: 'data:image/png;base64,YQ==',
    };
    put.mockImplementationOnce(async (collection, id, payload) => {
      rows.set(id, { collection, id, payload, updatedAt: 1 });
      throw new Error('reply lost');
    });
    await store.saveCharacterCard(card);
    expect(paths.size).toBe(1);
    expect(await store.listCharacterCards()).toEqual([card]);
  });
  it('损坏文件隔离、禁止覆盖、重读恢复', async () => {
    const { store, paths, rows } = workspace();
    const card = {
      ...parseCharacterCardJson('{"name":"灯影"}'),
      avatarDataUrl: 'data:image/png;base64,YQ==',
    };
    const other = { ...card, id: 'other', name: '旁白' };
    await store.saveCharacterCard(card);
    await store.saveCharacterCard(other);
    const path = String(rows.get(card.id)?.payload.workshopFile);
    const original = paths.get(path)!;
    paths.set(path, '{');
    expect(await store.listCharacterCards()).toEqual([other]);
    expect(store.missingRecords('card').get(card.id)).toBe('灯影');
    await expect(store.saveCharacterCard(card)).rejects.toThrow('不能覆盖');
    paths.set(path, original);
    expect(await store.listCharacterCards()).toHaveLength(2);
    expect(store.missingRecords('card').size).toBe(0);
  });
  it('全局变量与本局变量只查自己的键，第三方变量名能安全往返', () => {
    const ctx = { userName: '我', charName: '你', globalVars: {}, localVars: {} };
    expect(expandTavernMacros('{{getvar::constructor}}{{getglobalvar::__proto__}}', ctx)).toBe('');
    expect(
      expandTavernMacros(
        '{{setvar::__proto__::1}}{{addvar::__proto__::2}}{{setglobalvar::constructor::渡口}}{{getvar::__proto__}}{{getglobalvar::constructor}}',
        ctx,
      ),
    ).toBe('3渡口');
    expect(Object.getPrototypeOf(ctx.localVars)).toBe(Object.prototype);
  });

  it('规则排序独立于更新顺序且新导入按文件顺序追加', async () => {
    const { store } = workspace();
    const rules = ['a', 'b', 'c', 'd'].map((id, workshopOrder) => ({
      ...normalizeRegexScript({ findRegex: id }, id),
      workshopOrder,
    }));
    for (const rule of rules.slice(0, 2)) await store.saveRegexScript(rule);
    await store.saveRegexOrder(['b', 'a']);
    for (const rule of rules.slice(2)) await store.saveRegexScript(rule);
    await store.saveRegexScript({ ...rules[0], disabled: true });
    expect((await store.listRegexScripts()).map((rule) => rule.id)).toEqual(['b', 'a', 'c', 'd']);
  });
  it('本局明确不选世界书与旧版按全部生效可区分', () => {
    const session = { enabledWorldBookIds: [] } as unknown as TheaterSession;
    expect(usesWorldBook(session, 'a')).toBe(true);
    expect(usesWorldBook({ ...session, worldBookPolicy: 'selected' }, 'a')).toBe(false);
    expect(usesWorldBook({ ...session, enabledWorldBookIds: ['b'] }, 'a')).toBe(false);
  });
});
