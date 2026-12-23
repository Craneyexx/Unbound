import { describe, expect, it } from 'vitest';
import { parseCharacterCardJson } from '@core/tavern/characterCard.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import {
  addPresetPrompt,
  createTavernPreset,
  DEFAULT_UNBOUND_PRESET,
  listPresetOrderGroups,
  movePresetPromptOrder,
  parseTavernPresetJson,
  selectPresetOrderGroup,
  serializeTavernPresetJson,
  setPresetPromptAssigned,
  togglePresetPromptOrder,
  type TavernPreset,
} from '@core/tavern/preset.js';
import { parseRegexScriptsJson } from '@core/tavern/regexPipeline.js';
import {
  inspectWorldBooks,
  normalizeWorldBookEntry,
  parseWorldBookJson,
  parseWorldBookObject,
  scanWorldBooks,
  serializeWorldBookJson,
  splitWorldBookKeys,
} from '@core/tavern/worldBook.js';
import { assembleTheaterPrompt, previewWorldBookScan } from '@core/theater/promptAssembler.js';

function message(content: string, role: ChatTurnMessage['role'] = 'user'): ChatTurnMessage {
  return { id: content, name: role, role, content, swipes: [content], swipeIndex: 0, createdAt: 0 };
}

function editedPreset() {
  const preset = createTavernPreset('雾港');
  preset.prompts.find((p) => p.identifier === 'main')!.content = '序';
  preset.prompts.find((p) => p.identifier === 'authorNote')!.content = '作者注';
  preset.prompts.find((p) => p.identifier === 'jailbreak')!.content = '后记';
  return preset;
}

const card = parseCharacterCardJson(JSON.stringify({ name: '安宁', description: '守灯人' }));
const history = [message('第一行'), message('第二行', 'assistant'), message('要过河')];
const base = {
  history,
  userName: '我',
  characterName: '安宁',
  localVars: {},
  globalVars: {},
  pureTavernMode: true,
  characterCard: card,
  worldBooks: [],
  regexScripts: [],
};

describe('Stage 3 · World Info source and editor', () => {
  it('keeps regex literals, escaped delimiters and punctuation intact while splitting plain keys', () => {
    expect(splitWorldBookKeys('  霜桥, /门{2,3}\\/别名/i，/[/,晴]/g\n灯塔\r\n错字,   ')).toEqual([
      '霜桥',
      '/门{2,3}\\/别名/i',
      '/[/,晴]/g',
      '灯塔',
      '错字',
    ]);
    expect(splitWorldBookKeys(' , \n，')).toEqual([]);
    expect(splitWorldBookKeys(' /river, 雾城, 海边')).toEqual(['/river', '雾城', '海边']);
  });

  it('reads embedded Character Book aliases and exports all edited properties without stale aliases or credentials', () => {
    const book = parseWorldBookJson(
      '\uFEFF' +
        JSON.stringify({
          data: {
            name: '原卡',
            character_book: {
              name: '航路',
              scan_depth: 1,
              theme: { color: '月色', api_key: 'SENSITIVE' },
              entries: [
                {
                  id: 8,
                  name: '船票',
                  keys: ['旧港'],
                  secondary_keys: ['火车'],
                  enabled: false,
                  insertion_order: 10,
                  position: 'before_char',
                  selective: true,
                  content: '旧港口。',
                  extensions: {
                    position: 4,
                    role: 1,
                    depth: 7,
                    selective_logic: 2,
                    scan_depth: 12,
                    match_whole_words: true,
                    case_sensitive: false,
                    vendor: ['风向', { password: 'SENSITIVE' }],
                  },
                },
              ],
            },
          },
        }),
    );
    expect(book.entries[0]).toMatchObject({
      uid: '8',
      comment: '船票',
      keys: ['旧港'],
      secondaryKeys: ['火车'],
      enabled: false,
      selectiveLogic: 'NOT_ANY',
      position: 'at_depth',
      depth: 7,
      role: 'user',
      order: 10,
      scanDepth: 12,
      matchWholeWords: true,
      caseSensitive: false,
    });
    Object.assign(book.entries[0], {
      comment: '新航路',
      keys: ['北岸'],
      secondaryKeys: ['南岸', '星球'],
      content: '正文。',
      enabled: true,
      constant: false,
      order: 805,
      position: 'after_an',
      depth: 0,
      role: 'assistant',
      caseSensitive: true,
      matchWholeWords: false,
      selectiveLogic: 'AND_ALL',
      scanDepth: undefined,
    });
    book.scanDepth = 0;
    book.enabled = false;
    const output = serializeWorldBookJson(book);
    expect(output).not.toContain('SENSITIVE');
    const raw = JSON.parse(output);
    expect(raw.theme).toEqual({ color: '月色' });
    expect(raw.entries[0]).toMatchObject({
      name: '新航路',
      key: ['北岸'],
      keys: ['北岸'],
      insertion_order: 805,
      keysecondary: ['南岸', '星球'],
      position: 3,
      role: 2,
      depth: 0,
      selectiveLogic: 3,
      enabled: true,
      disable: false,
      extensions: {
        position: 3,
        role: 2,
        depth: 0,
        selective_logic: 3,
        match_whole_words: false,
        vendor: ['风向', {}],
      },
    });
    const copy = parseWorldBookJson(output);
    expect(copy).toMatchObject({ name: '航路', enabled: false, scanDepth: 0 });
    const { raw: source, ...fields } = book.entries[0];
    expect(source.name).toBe('船票');
    expect(copy.entries[0]).toMatchObject(fields);
  });

  it('does not collapse repeated uids, reorder sparse rows on append, or revive removed rows', () => {
    const book = parseWorldBookObject({
      entries: {
        5: { uid: 2, content: '甲', constant: true },
        31: { uid: 2, content: '乙', constant: true },
      },
    });
    expect(new Set(book.entries.map((item) => item.uid)).size).toBe(2);
    book.entries.push(normalizeWorldBookEntry({ content: '丙', constant: true }, 'new'));
    const copy = parseWorldBookJson(serializeWorldBookJson(book));
    expect(copy.entries.map((entry) => entry.content)).toEqual(['甲', '乙', '丙']);
    copy.entries.splice(0, 1);
    expect(
      parseWorldBookJson(serializeWorldBookJson(copy)).entries.map((entry) => entry.content),
    ).toEqual(['乙', '丙']);
  });

  it.each([
    ['AND_ANY', 0, [false, true, true]],
    ['NOT_ALL', 1, [true, true, false]],
    ['NOT_ANY', 2, [true, false, false]],
    ['AND_ALL', 3, [false, false, true]],
  ] as const)('requires a primary key before applying %s', (logic, value, expected) => {
    const book = parseWorldBookObject([
      {
        key: '桥,渡口',
        keysecondary: ['灯', '/Cloud/i'],
        selectiveLogic: String(value),
        content: '条文',
      },
    ]);
    expect(book.entries[0].selectiveLogic).toBe(logic);
    const scan = (line: string) => inspectWorldBooks([book], [line])[0];
    expect(scan('灯 Cloud').accepted).toBe(false);
    expect(['桥', '桥灯', '桥灯和CLOUD'].map((line) => scan(line).accepted)).toEqual(expected);
    expect(scan('渡口的桥灯和cloud')).toMatchObject({
      matchedKeys: ['桥', '渡口'],
      matchedSecondaryKeys: ['灯', '/Cloud/i'],
    });
  });

  it('handles word boundaries, case, zero scan depth and an entry-specific override without a fixed history cap', () => {
    const book = parseWorldBookObject({
      scanDepth: 0,
      entries: [
        { key: ['北岸'], content: '从不扫描对话' },
        { key: ['北岸'], content: '远处北岸', matchWholeWords: true, scanDepth: 2000 },
        {
          key: ['Cloud'],
          content: 'Cloud',
          caseSensitive: true,
          matchWholeWords: true,
          scanDepth: 1,
        },
        { key: ['港'], content: '常驻', constant: true },
      ],
    });
    const lines = ['「北岸」', ...Array(1200).fill('海'), 'cloud Cloudy'];
    expect(scanWorldBooks([book], lines).map((r) => r.entry.content)).toEqual(['远处北岸', '常驻']);
    expect(inspectWorldBooks([book], [...lines, 'Cloud.'])[2]).toMatchObject({
      accepted: true,
      matchedKeys: ['Cloud'],
    });
    expect(inspectWorldBooks([book], lines, '原著北岸')[0].accepted).toBe(true);
  });

  it('checks late keys and different scan windows on a manuscript-length message', () => {
    const entries = Array.from({ length: 1002 }, (_, i) => ({
      key: [`灯塔 #${i}/Anchor`],
      content: `Route ${i}`,
      scanDepth: 1 + (i % 2),
    }));
    const book = parseWorldBookObject(entries);
    const recent = [
      '灯塔 #999/ANCHOR 灯塔 #1000/ANCHOR',
      '海风与潮水'.repeat(12000) + '灯塔 #1001/anchor',
    ];
    expect(scanWorldBooks([book], recent).map((row) => row.entry.content)).toEqual([
      'Route 999',
      'Route 1001',
    ]);
  });

  it('explains disabled, invalid, unhandled and empty entries without treating outlets as ordinary lore', () => {
    const book = parseWorldBookObject([
      { content: '隐藏', key: ['灯'], disable: true },
      { content: '无效', key: ['/(/g'] },
      { content: '出口', constant: true, position: 7, outletName: 'dock' },
      { content: ' ', constant: true },
      { content: '正常', constant: true },
    ]);
    const trial = previewWorldBookScan([book], ['灯']);
    expect(trial.evidence.map((row) => row.reason)).toEqual([
      '条目已停用',
      '主关键词正则无效',
      '尚未适配此插入位置',
      '设定正文为空',
      '常驻',
    ]);
    expect(trial.activatedLore.map((hit) => hit.text)).toEqual(['正常']);
    expect(JSON.parse(serializeWorldBookJson(book)).entries['2']).toMatchObject({
      position: 7,
      outletName: 'dock',
    });
    book.enabled = false;
    expect(
      previewWorldBookScan([book], ['灯']).evidence.every((row) => row.reason === '世界书已停用'),
    ).toBe(true);
  });
});

describe('Stage 3 · Preset definitions, order groups and sampling', () => {
  it('preserves the six edited sampling values, different aliases, untouched unknown metadata and no connection secrets', () => {
    const p = parseTavernPresetJson(
      '\uFEFF' +
        JSON.stringify({
          preset_name: '旧目录',
          main_prompt: '旧提示',
          temp: '0.7',
          top_p: 0.9,
          topK: 40,
          pres_pen: -1.2,
          freq_pen: '0.4',
          openai_max_tokens: 100,
          max_response_tokens: 90,
          stop: ['尾声'],
          custom_include_body: JSON.stringify({ replySchema: { edition: 42 }, api_key: 'SECRET' }),
          profile: { headers: { authorization: 'SECRET' }, creative: { tint: '#334455' } },
        }),
    );
    expect(p.sampling).toMatchObject({
      temperature: 0.7,
      top_p: 0.9,
      top_k: 40,
      presence_penalty: -1.2,
      frequency_penalty: 0.4,
      max_tokens: 100,
    });
    expect(JSON.stringify(p)).not.toContain('SECRET');
    p.sampling = {
      ...p.sampling,
      temperature: 0,
      top_p: 0,
      top_k: 0,
      presence_penalty: 0.03,
      frequency_penalty: -0.4,
      max_tokens: 210000,
    };
    p.name = '新目录';
    p.prompts[0].content = '新提示';
    const serialized = serializeTavernPresetJson(p);
    expect(serialized).not.toContain('SECRET');
    expect(JSON.parse(serialized)).toMatchObject({
      name: '新目录',
      preset_name: '新目录',
      main_prompt: '新提示',
      temp: 0,
      topK: 0,
      pres_pen: 0.03,
      freq_pen: -0.4,
      max_response_tokens: 210000,
      max_tokens: 210000,
      openai_max_tokens: 210000,
      profile: { creative: { tint: '#334455' } },
    });
    const copy = parseTavernPresetJson(serialized);
    expect(copy.sampling).toEqual(p.sampling);
    expect(copy.customIncludeBody).toEqual({ replySchema: { edition: 42 } });
    copy.sampling = { stop: ['尾声'] };
    expect(parseTavernPresetJson(serializeTavernPresetJson(copy)).sampling).toEqual({
      stop: ['尾声'],
    });
  });

  it('retains separate order, switches, row extensions and shared body edits across groups and export', () => {
    let preset = parseTavernPresetJson(
      JSON.stringify({
        prompts: [
          {
            identifier: 'main',
            role: 'system',
            name: '主提示',
            content: '旧',
            extensions: { color: '杏' },
          },
          { identifier: 'spare', role: 'user', content: '未编排' },
        ],
        prompt_order: [
          {
            character_id: 9,
            order: [{ identifier: 'main', enabled: true }, { identifier: 'chatHistory' }],
          },
          { opaque: ['future'] },
          {
            character_id: 100001,
            vendor: 7,
            order: [
              { identifier: 'main', enabled: true, extras: { v: 1 } },
              { identifier: 'chatHistory' },
            ],
          },
        ],
      }),
    );
    expect(listPresetOrderGroups(preset)).toEqual([
      { index: 0, characterId: '9', selected: false, count: 2 },
      { index: 2, characterId: '100001', selected: true, count: 2 },
    ]);
    expect(preset.prompts.find((p) => p.identifier === 'chatHistory')).toMatchObject({
      marker: true,
    });
    preset = movePresetPromptOrder(togglePresetPromptOrder(preset, 'main'), 'main', 1);
    preset = setPresetPromptAssigned(preset, 'spare', true);
    expect(preset.order[2]).toMatchObject({ identifier: 'spare', enabled: false });
    preset = setPresetPromptAssigned(preset, 'spare', false);
    preset = selectPresetOrderGroup(preset, 0);
    preset.prompts = preset.prompts.map((p) =>
      p.identifier === 'main' ? { ...p, content: '共享' } : p,
    );
    expect(assembleTheaterPrompt({ ...base, preset }).messages[0].content).toBe('共享');
    const output = serializeTavernPresetJson(preset);
    const saved = JSON.parse(output);
    expect(saved.prompt_order[1]).toEqual({ opaque: ['future'] });
    expect(saved.prompt_order[2]).toMatchObject({
      vendor: 7,
      order: [
        { identifier: 'chatHistory' },
        { identifier: 'main', enabled: false, extras: { v: 1 } },
      ],
    });
    const restored = parseTavernPresetJson(output);
    expect(restored.selectedOrderIndex).toBe(0);
    expect(restored.prompts[0]).toMatchObject({ content: '共享', extensions: { color: '杏' } });
    const global = selectPresetOrderGroup(restored, 2);
    expect(
      assembleTheaterPrompt({ ...base, preset: global }).messages.map((m) => m.content),
    ).toEqual(history.map((m) => m.content));
    expect(global.prompts.map((p) => p.identifier)).toContain('spare');
  });

  it('never executes an intentionally empty order and keeps imported flat orders editable', () => {
    const main = { identifier: 'main', content: '应当保留', role: 'system' };
    const empty = parseTavernPresetJson(
      JSON.stringify({ prompts: [main], prompt_order: [{ character_id: 100001, order: [] }] }),
    );
    expect(assembleTheaterPrompt({ ...base, preset: empty }).messages).toEqual([]);
    expect(empty.prompts.some((p) => p.identifier === 'chatHistory')).toBe(true);
    const emptyFlat = parseTavernPresetJson(JSON.stringify({ prompts: [main], prompt_order: [] }));
    expect(assembleTheaterPrompt({ ...base, preset: emptyFlat }).messages).toEqual([]);
    const flat = parseTavernPresetJson(
      JSON.stringify({
        prompts: [main],
        prompt_order: [
          { identifier: 'main', enabled: true, color: '蓝' },
          { identifier: 'chatHistory', enabled: false },
        ],
      }),
    );
    expect(assembleTheaterPrompt({ ...base, preset: flat }).messages).toEqual([
      { role: 'system', content: '应当保留' },
    ]);
    expect(JSON.parse(serializeTavernPresetJson(flat)).prompt_order[0].color).toBe('蓝');
    const legacy = parseTavernPresetJson(JSON.stringify({ prompts: [main] }));
    expect(
      assembleTheaterPrompt({ ...base, preset: legacy }).messages.map((m) => m.content),
    ).toEqual(['应当保留', ...history.map((m) => m.content)]);
  });

  it('preserves opaque prompt properties and untouched body formatting when changing just an order', () => {
    const body = '{ "vendor_opt": { "theme": "卓青" } }';
    const preset = parseTavernPresetJson(
      JSON.stringify({
        custom_include_body: body,
        prompts: [
          {
            identifier: 'modern',
            role: 'writer',
            content: '原句',
            injection_position: 'vendor-layout',
            extra: 7,
          },
        ],
      }),
    );
    const result = JSON.parse(serializeTavernPresetJson(togglePresetPromptOrder(preset, 'modern')));
    expect(result.custom_include_body).toBe(body);
    expect(result.prompts[0]).toMatchObject({
      role: 'writer',
      injection_position: 'vendor-layout',
      extra: 7,
    });
    expect(result.prompt_order[0].order[0].enabled).toBe(false);
  });

  it('binds numeric identifiers, respects string switches and uses the definition when an order omits its switch', () => {
    const preset = parseTavernPresetJson(
      JSON.stringify({
        prompts: [
          { identifier: 7, role: 'user', content: '数字键' },
          { identifier: 'second', content: '作者关闭', enabled: 'false' },
        ],
        prompt_order: [
          {
            character_id: 100001,
            order: [
              { identifier: 7 },
              { identifier: 'second' },
              { identifier: 'chatHistory', enabled: 0 },
            ],
          },
          {
            character_id: 8,
            order: [
              { identifier: 7, enabled: 'false' },
              { identifier: 'second', enabled: '1' },
            ],
          },
        ],
      }),
    );
    const run = (p: TavernPreset) => assembleTheaterPrompt({ ...base, preset: p }).messages;
    expect(run(preset)).toEqual([{ role: 'user', content: '数字键' }]);
    const second = selectPresetOrderGroup(preset, 1);
    expect(run(second)).toEqual([{ role: 'system', content: '作者关闭' }]);
    expect(run(parseTavernPresetJson(serializeTavernPresetJson(second)))).toEqual(run(second));
  });

  it('retains custom roles, unrestricted content, toggles and physical ordering after storage and reimport', () => {
    const text = '首段\n' + '长文'.repeat(10000) + '\n末段  ';
    let preset = addPresetPrompt(editedPreset(), {
      name: '晚课',
      content: text,
      role: 'assistant',
    });
    const custom = preset.prompts[preset.prompts.length - 1].identifier;
    preset = movePresetPromptOrder(preset, custom, -1);
    const restored = parseTavernPresetJson(
      serializeTavernPresetJson(JSON.parse(JSON.stringify(preset))),
    );
    const sent = assembleTheaterPrompt({ ...base, preset: restored }).messages;
    expect(sent.slice(-2)).toEqual([
      { role: 'assistant', content: text },
      { role: 'system', content: '后记' },
    ]);
    expect(
      assembleTheaterPrompt({
        ...base,
        preset: togglePresetPromptOrder(restored, custom),
      }).messages.map((m) => m.content),
    ).not.toContain(text);
  });
});

describe('Stage 3 · actual prompt placement and the local scan panel', () => {
  const book = parseWorldBookObject({
    entries: [
      { content: '深度一后', constant: true, position: 4, depth: 1, order: 201 },
      { content: '角色后', constant: true, position: 1, order: 1 },
      { content: '深度零', constant: true, position: 4, depth: 0, role: 2 },
      { content: '作者注后', constant: true, position: 3 },
      { content: '角色前晚', constant: true, position: 0, order: 250 },
      { content: '超深', constant: true, position: 4, depth: 8000, role: 1 },
      { content: '角色前早', constant: true, position: 0, order: 100 },
      { content: '深度一前', key: ['过河'], position: 4, depth: 1, role: 1, order: 9 },
      { content: '作者注前', constant: true, position: 2 },
    ],
  });

  it('agrees on messages, keyword evidence and order for all five destinations and equal-depth rows', () => {
    const preset = editedPreset();
    const live = assembleTheaterPrompt({ ...base, preset, worldBooks: [book] });
    const trial = previewWorldBookScan(
      [book],
      history.map((m) => m.content),
      { preset, characterCard: card },
    );
    expect(trial.messages).toEqual(live.messages);
    expect(trial.activatedLore).toEqual(live.activatedLore);
    expect(live.messages.map((m) => m.content)).toEqual([
      '序',
      '角色前早\n\n角色前晚',
      '守灯人',
      '角色后',
      '作者注前',
      '作者注',
      '作者注后',
      '超深',
      '第一行',
      '第二行',
      '深度一前',
      '深度一后',
      '要过河',
      '深度零',
      '后记',
    ]);
    expect(live.messages[7].role).toBe('user');
    expect(live.messages[13].role).toBe('assistant');
    expect(trial.activatedLore.map((h) => h.messageIndex)).toEqual([1, 1, 3, 4, 6, 7, 10, 11, 13]);
    expect(trial.activatedLore.find((h) => h.text === '深度一前')?.matchedKeys).toEqual(['过河']);
    for (const hit of trial.activatedLore)
      expect(trial.messages[hit.messageIndex].content).toContain(hit.text);
  });

  it('respects reordered or disabled relative slots and a disabled history never falls back to sending the chat', () => {
    let preset = editedPreset();
    preset = movePresetPromptOrder(preset, 'worldInfoBefore', 1);
    const run = (p: TavernPreset) =>
      previewWorldBookScan([book], ['过河'], { preset: p, characterCard: card });
    expect(
      run(preset)
        .messages.map((m) => m.content)
        .slice(1, 3),
    ).toEqual(['守灯人', '角色前早\n\n角色前晚']);
    for (const id of ['worldInfoBefore', 'chatHistory', 'authorNote'])
      preset = togglePresetPromptOrder(preset, id);
    const trial = run(preset);
    expect(trial.messages.map((m) => m.content)).toEqual(['序', '守灯人', '角色后', '后记']);
    expect(trial.activatedLore.map((h) => h.text)).toEqual(['角色后']);
    expect(
      trial.evidence.filter((r) => !r.accepted).every((r) => r.reason.includes('未启用')),
    ).toBe(true);
  });

  it('separates legacy author note anchors from character slots and keeps depth-zero within chat', () => {
    const trial = previewWorldBookScan([book], ['要过河'], { preset: DEFAULT_UNBOUND_PRESET });
    const prose = trial.messages.map((m) => m.content);
    expect(prose.indexOf('作者注前')).toBeGreaterThan(prose.indexOf('角色后'));
    expect(prose.indexOf('作者注后')).toBeLessThan(prose.indexOf('超深'));
    expect(prose.indexOf('深度零')).toBe(prose.indexOf('要过河') + 1);
  });

  it('uses a raw author note at its marker and drops both surrounding groups when switched off', () => {
    const preset = parseTavernPresetJson(
      JSON.stringify({
        authors_note: '岸边的{{char}}',
        prompts: [{ identifier: 'authorsNote', marker: true }],
        prompt_order: [{ identifier: 'authorsNote' }],
      }),
    );
    const run = (p: TavernPreset) =>
      previewWorldBookScan([book], [], { preset: p, characterCard: card });
    expect(run(preset).messages.map((m) => m.content)).toEqual([
      '作者注前',
      '岸边的安宁',
      '作者注后',
    ]);
    expect(run(togglePresetPromptOrder(preset, 'authorsNote')).messages).toEqual([]);
  });

  it('combines absolute custom instructions with lore and honors the generation trigger', () => {
    const preset = addPresetPrompt(editedPreset(), {
      name: '提醒',
      role: 'assistant',
      content: '在此之前',
    });
    Object.assign(preset.prompts[preset.prompts.length - 1], {
      injection_position: 1,
      injection_depth: 1,
      injection_order: 100,
      injection_trigger: ['regenerate'],
    });
    const initial = assembleTheaterPrompt({ ...base, preset, worldBooks: [book] });
    expect(initial.messages.map((m) => m.content)).not.toContain('在此之前');
    const retry = assembleTheaterPrompt({
      ...base,
      preset,
      worldBooks: [book],
      generationType: 'regenerate',
    });
    expect(retry.messages.slice(10, 13)).toEqual([
      { role: 'user', content: '深度一前' },
      { role: 'assistant', content: '在此之前' },
      { role: 'system', content: '深度一后' },
    ]);
  });

  it('does not report enhancements as sent when the preset withholds the entire chat block', () => {
    const preset = togglePresetPromptOrder(editedPreset(), 'chatHistory');
    const result = assembleTheaterPrompt({
      ...base,
      preset,
      pureTavernMode: false,
      dataBankDocs: [
        {
          id: 'ref',
          title: '指引',
          content: '过河先点灯',
          tags: [],
          scope: 'global',
          enabled: true,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    });
    expect(result.messages.map((m) => m.content).join('')).not.toContain('过河');
    expect(result.dataBankHits).toEqual([]);
  });

  it('expands nested actor substitutions in scenario, personality and world slot formats exactly once', () => {
    const preset = editedPreset();
    preset.raw = {
      scenario_format: '场景 {{scenario}}',
      personality_format: '性格 {{personality}}',
      wi_format: '地理 {{user}} {0}',
    };
    const result = assembleTheaterPrompt({
      ...base,
      preset,
      history: [],
      characterCard: { ...card, scenario: '{{user}}入港', personality: '{{char}}守灯' },
      worldBooks: [parseWorldBookObject([{ content: '$1 / {0} / {{char}}', constant: true }])],
    });
    expect(result.messages.map((m) => m.content)).toEqual([
      '序',
      '地理 我 $1 / {0} / 安宁',
      '守灯人',
      '性格 安宁守灯',
      '场景 我入港',
      '作者注',
      '后记',
    ]);
  });

  it('uses actual macro and regex output in the scan without persisting variables, executing filtered lore or leaking reasoning', () => {
    const preset = editedPreset();
    preset.prompts[0].content = '{{setglobalvar::place::北岸}}';
    const book = parseWorldBookObject([
      { content: '{{getglobalvar::place}}的{{char}}', key: ['{{user}}'], position: 0 },
      { content: '原文', constant: true, position: 4, depth: 2 },
      { content: '原文', constant: true, position: 4, depth: 1 },
      { content: '不应进入日志', constant: true },
      { content: '{{setglobalvar::changed::yes}}改写', constant: true, position: 1 },
      { content: '泄露', key: ['机密'] },
    ]);
    const scripts = parseRegexScriptsJson(
      JSON.stringify([
        {
          findRegex: '原文',
          replaceString: '处理后',
          placement: [5],
          minDepth: 2,
          maxDepth: 2,
          promptOnly: true,
        },
        { findRegex: '不应进入日志', replaceString: '', placement: [5] },
        { findRegex: '消息', replaceString: '助手', placement: [2] },
      ]),
    );
    const globals = { place: '南岸' };
    const actual = assembleTheaterPrompt({
      ...base,
      history: [
        message('系统消息', 'system'),
        { ...message('<think>机密</think>消息', 'assistant'), reasoning: '机密' },
        message('我'),
      ],
      preset: togglePresetPromptOrder(preset, 'worldInfoAfter'),
      worldBooks: [book],
      regexScripts: scripts,
      globalVars: globals,
    });
    expect(actual.activatedLore.map((r) => r.text)).toEqual(['北岸的安宁', '处理后', '原文']);
    expect(actual.messages.map((m) => m.content)).toEqual([
      '北岸的安宁',
      '守灯人',
      '作者注',
      '系统消息',
      '处理后',
      '助手',
      '原文',
      '我',
      '后记',
    ]);
    expect(actual.globalVars).toEqual({ place: '北岸' });
    expect(globals).toEqual({ place: '南岸' });
    expect(actual.evidence[3].reason).toContain('正文为空');
    expect(actual.evidence[5].reason).toBe('主关键词未命中');
  });

  it('keeps individual card slots, override policy and example speaker roles in pure mode', () => {
    const preset = editedPreset();
    const actor = parseCharacterCardJson(
      JSON.stringify({
        name: '渡鸦',
        description: '信使',
        personality: '笃定',
        scenario: '塔楼',
        mes_example: '<START>\n{{user}}: 路呢？\n{{char}}：往南。\n步行。',
        system_prompt: '原卡 {{original}}',
        post_history_instructions: '卡尾',
      }),
    );
    const run = (p: TavernPreset) =>
      assembleTheaterPrompt({ ...base, preset: p, characterCard: actor, history: [] }).messages;
    expect(run(preset)).toEqual([
      { role: 'system', content: '原卡 序' },
      { role: 'system', content: '信使' },
      { role: 'system', content: '笃定' },
      { role: 'system', content: '塔楼' },
      { role: 'user', content: '路呢？' },
      { role: 'assistant', content: '往南。\n步行。' },
      { role: 'system', content: '作者注' },
      { role: 'system', content: '卡尾' },
    ]);
    preset.prompts[0].forbid_overrides = true;
    expect(run(togglePresetPromptOrder(preset, 'scenario')).map((m) => m.content)).toEqual([
      '序',
      '信使',
      '笃定',
      '路呢？',
      '往南。\n步行。',
      '作者注',
      '卡尾',
    ]);
  });

  it('avoids duplicate card instructions or dangling original placeholders when enhancements are on', () => {
    const preset = editedPreset();
    preset.prompts[0].content = '序 {{original}}';
    preset.prompts[preset.prompts.length - 1].injection_trigger = ['regenerate'];
    const actor = { ...card, systemPrompt: '卡首{{original}}', postHistoryInstructions: '卡尾' };
    const result = assembleTheaterPrompt({
      ...base,
      preset,
      characterCard: actor,
      history: [],
      pureTavernMode: false,
      enableMemoryLedger: false,
    });
    const text = result.messages.map((m) => m.content).join('\n');
    expect(text).toContain('序 卡首');
    expect(text.match(/卡首/g)).toHaveLength(1);
    expect(text).not.toContain('{{original}}');
    expect(text).not.toContain('卡尾');
  });
});
