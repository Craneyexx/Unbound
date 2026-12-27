import { describe, expect, it, vi } from 'vitest';
import type { FilePort, StoragePort, StorageRecord } from '@core/ports/index.js';
import { buildOpenAIRequestBody } from '@core/ai/client.js';
import {
  inspectChatJsonlDependencies,
  parseChatJsonl,
  type ChatTurnMessage,
} from '@core/tavern/chatJsonl.js';
import { expandTavernMacros } from '@core/tavern/macros.js';
import {
  importTavernPluginText,
  normalizeInstalledPlugin,
  pluginTierLabel,
  resolveRelativeAssetUrl,
  resolveRemotePluginCandidates,
  resolveRemotePluginUrl,
  TavernPluginStore,
} from '@core/tavern/pluginImporter.js';
import {
  currentPresetFields,
  DEFAULT_UNBOUND_PRESET,
  getPresetCustomExcludeBody,
  getPresetEmbeddedHelperScripts,
  getPresetEmbeddedRegexScripts,
  getPresetOrderGroupMeta,
  getPresetScheduledTasks,
  getPresetSPresetConfig,
  parseTavernPresetJson,
  serializeTavernPresetJson,
  togglePresetPromptOrder,
} from '@core/tavern/preset.js';
import { layoutTavernMessages } from '@core/tavern/promptLayout.js';
import {
  buildScheduledTaskMessages,
  DEFAULT_XIAOBAI_RUNTIME_PREFS,
  extractTaskJsBody,
  extractTaggedVariablesFromTaskOutput,
  isTaskJsCommand,
  normalizeXiaobaiRuntimePrefs,
  parseScheduledTasksJson,
  ScheduledTaskStore,
  serializeScheduledTaskJson,
  shouldTriggerScheduledTask,
} from '@core/tavern/scheduledTasks.js';
import {
  applyChatSquash,
  applyFinalRequestBodyProcessing,
  applyOutputPreprocessing,
  applyPromptPostProcessing,
  stripDirectiveMarkers,
} from '@core/tavern/spresetEngine.js';
import { executeSTScript, isSTScriptInput, splitSTScriptPipeline } from '@core/tavern/stscriptParser.js';
import {
  buildTavernBridgeBootstrapScript,
  computeActiveRuntimeScope,
  createHostRpcDispatcher,
  rewriteCardParentAccess,
  rewriteScriptParentAccess,
} from '@core/tavern/tavernHostRuntime.js';
import {
  buildStExtensionHostBootstrapScript,
  ST_EXTENSION_HOST_DOM_HTML,
  tokensToSmartThemeCssVars,
} from '@core/tavern/stExtensionHostRuntime.js';
import {
  extractTavernHelperSyncDelta,
  seedTavernHelperExtensionSettings,
} from '@core/tavern/tavernHelperSync.js';
import { BUILTIN_THEMES } from '@core/theme/tokens.js';
import {
  canonicalizeHostModulePath,
  discoverRelativeImports,
  rewriteExtensionModuleSource,
} from '@core/tavern/stHostModuleRewriter.js';
import {
  applyVariableAddition,
  readVariablePath,
  writeVariablePath,
} from '@core/tavern/variablePath.js';
import { detectWorkshopImportKind } from '@core/tavern/workbench3dLogic.js';
import { parseWorldBookJson } from '@core/tavern/worldBook.js';
import {
  extractTurnSegments,
  splitProseDetailsBlocks,
  stripOrphanClosingTags,
} from '@core/theater/frontendCardDetector.js';
import {
  createClartePresetFixture,
  createEclipsePresetFixture,
  createGemini4NPresetFixture,
  createMeowssiahPresetFixture,
  createStandaloneWorldbookFixture,
  createTransAmPresetFixture,
  createTwintailsPluginFixture,
} from '../fixtures/stage7eFixtures.js';

function createMemoryStorage(): StoragePort {
  const cols = new Map<string, Map<string, StorageRecord>>();
  return {
    backendKind: 'memory',
    async init() {},
    async count(col) {
      return cols.get(col)?.size ?? 0;
    },
    async get(col, id) {
      return cols.get(col)?.get(id) ?? null;
    },
    async list(col) {
      return Array.from(cols.get(col)?.values() ?? []);
    },
    async put(col, id, payload) {
      let map = cols.get(col);
      if (!map) {
        map = new Map();
        cols.set(col, map);
      }
      const record: StorageRecord = {
        collection: col,
        id,
        payload,
        updatedAt: Date.now(),
      };
      map.set(id, record);
      return record;
    },
    async remove(col, id) {
      cols.get(col)?.delete(id);
    },
  };
}

function createMemoryFiles(): FilePort {
  const store = new Map<string, string>();
  return {
    backendKind: 'memory',
    async init() {},
    async writeBytes(path, data, mimeType = 'application/octet-stream') {
      return { path, size: data.byteLength, mimeType, updatedAt: Date.now() };
    },
    async readBytes() {
      return null;
    },
    async writeText(path, text, mimeType = 'text/plain') {
      store.set(path, text);
      return { path, size: text.length, mimeType, updatedAt: Date.now() };
    },
    async readText(path) {
      return store.get(path) ?? null;
    },
    async exists(path) {
      return store.has(path);
    },
    async remove(path) {
      store.delete(path);
    },
    async list() {
      return Array.from(store.entries()).map(([path, text]) => ({
        path,
        size: text.length,
        mimeType: 'application/json',
        updatedAt: Date.now(),
      }));
    },
  };
}

describe('Stage 7E · VariablePath nested dotted operations', () => {
  it('reads/writes nested JSON objects & arrays while keeping literal dotted and prototype keys safe', () => {
    const vars: Record<string, string> = {};
    writeVariablePath('scene.mood', '雨夜', vars);
    writeVariablePath('scene.items.0', '铜钥匙', vars);
    expect(readVariablePath('scene.mood', vars)).toBe('雨夜');
    expect(readVariablePath('scene.items.0', vars)).toBe('铜钥匙');

    // Literal dotted key wins over nested traversal
    vars['a.b'] = 'literal';
    expect(readVariablePath('a.b', vars)).toBe('literal');
    writeVariablePath('a.b', 'updated', vars);
    expect(vars['a.b']).toBe('updated');

    // Scalar root must never be overwritten into an object container
    vars['hp'] = '100';
    writeVariablePath('hp.max', '120', vars);
    expect(vars['hp']).toBe('100');
    expect(vars['hp.max']).toBe('120');

    // Deletion
    writeVariablePath('scene.mood', null, vars);
    expect(readVariablePath('scene.mood', vars)).toBeUndefined();

    // Array & numeric addition
    expect(applyVariableAddition('["a"]', 'b', false)).toEqual(['a', 'b']);
    expect(applyVariableAddition('10', '5', false)).toBe('15');
    expect(applyVariableAddition('雾', '雨', false)).toBe('雾雨');
  });
});

describe('Stage 7E · Balanced macro expansion engine', () => {
  it('handles comments, trim, random/pick, lastGenerationType, xbgetvar, multiline setvar, conditionals, shorthand, and MacroNest', () => {
    const localVars: Record<string, string> = {
      scene: JSON.stringify({ mood: '幽暗', level: 2 }),
    };
    const globalVars: Record<string, string> = { gflag: 'on' };
    const ctx = {
      charName: '林晚',
      userName: '沈青',
      lastUserMessage: '推开门',
      lastMessageId: 4,
      generationType: 'regenerate',
      pickSeed: 'seed-1',
      localVars,
      globalVars,
      rng: () => 0.99,
      macroNest: true,
    };

    expect(
      expandTavernMacros(
        '前文   {{// 单行注释}} {{//}}块注释{{///}} {{trim}}  后文',
        ctx,
      ),
    ).toBe('前文后文');

    expect(expandTavernMacros('{{random::甲::乙::丙}}', ctx)).toBe('丙');
    const pick1 = expandTavernMacros('{{pick::春::夏::秋::冬}}', ctx);
    const pick2 = expandTavernMacros('{{pick::春::夏::秋::冬}}', ctx);
    expect(pick1).toBe(pick2);

    expect(expandTavernMacros('{{lastGenerationType}}|{{lastMessageId}}|{{xbgetvar::scene.mood}}', ctx)).toBe(
      'regenerate|4|幽暗',
    );

    // Multiline setvar & JSON braces inside setvar
    expandTavernMacros('{{setvar::note::第一行\n第二行}}{{setvar::cfg::{"a":1,"b":"ok"}}}', ctx);
    expect(readVariablePath('note', localVars)).toBe('第一行\n第二行');
    expect(readVariablePath('cfg.b', localVars)).toBe('ok');

    // Conditionals & shorthand
    expect(expandTavernMacros('{{if gflag}}启用{{else}}关闭{{/if}}', ctx)).toBe('启用');
    expect(expandTavernMacros('{{if $gflag}}全局开{{/if}}', ctx)).toBe('全局开');
    expect(expandTavernMacros('{{.hp = 5}}{{.hp++}}|{{.hp}}', ctx)).toBe('6|6');

    // MacroNest recursive resolution
    expandTavernMacros('{{setvar::inner::{{char}}}}{{setvar::outer::{{getvar::inner}}在此}}', ctx);
    expect(expandTavernMacros('{{getvar::outer}}', ctx)).toBe('林晚在此');
  });
});

describe('Stage 7E · Real sanitized ecosystem fixtures (all 7 profiles)', () => {
  it('parses Meowssiah-2.1.9-3 keeping prompt_order[0](100000 xiaobai_ext) and prompt_order[1](100001, 54 prompts) intact', () => {
    const raw = JSON.stringify(createMeowssiahPresetFixture());
    const preset = parseTavernPresetJson(raw);

    const groupMeta = getPresetOrderGroupMeta(preset);
    expect(groupMeta).toHaveLength(2);
    expect(groupMeta[0].characterId).toBe('100000');
    expect(groupMeta[0].hasXiaobaiExt).toBe(true);
    expect(groupMeta[1].characterId).toBe('100001');
    expect(groupMeta[1].orderCount).toBe(54);
    expect(preset.order).toHaveLength(54);

    // Round-trip preserves 100000 xiaobai_ext
    const roundTripped = parseTavernPresetJson(serializeTavernPresetJson(preset));
    expect(getPresetScheduledTasks(roundTripped)).toHaveLength(1);
    expect(getPresetScheduledTasks(roundTripped)[0].name).toBe('Sogon 场景分析');

    // SPreset + regex (8 base + 1 xiaobai_ext binding) + helper scripts (SPreset, 菜单)
    const sp = getPresetSPresetConfig(preset);
    expect(sp.present).toBe(true);
    expect(sp.macroNest).toBe(true);
    expect(sp.forcedPostProcessing?.mode).toBe('merge');
    expect(getPresetCustomExcludeBody(preset)).toEqual(['seed']);
    expect(getPresetEmbeddedRegexScripts(preset)).toHaveLength(9);
    expect(getPresetEmbeddedHelperScripts(preset).map((s) => s.name)).toEqual(['SPreset', '菜单']);
  });

  it('imports 5 MB+ preset & 3.1 MB Twintails plugin with zero truncation via WorkshopRecords FilePort offload', async () => {
    // 5.1 MB preset (large unknown extension metadata)
    const largePresetRaw = JSON.stringify({
      ...createGemini4NPresetFixture(),
      extensions: {
        ...createGemini4NPresetFixture().extensions,
        padding: 'P'.repeat(5_100_000),
      },
    });
    expect(largePresetRaw.length).toBeGreaterThan(5_000_000);
    const parsedPreset = parseTavernPresetJson(largePresetRaw);
    expect(parsedPreset.prompts).toHaveLength(163);
    expect(getPresetEmbeddedRegexScripts(parsedPreset)).toHaveLength(30);
    expect(getPresetEmbeddedHelperScripts(parsedPreset)).toHaveLength(9);

    // 3.1 MB Twintails plugin package
    const ttFixture = createTwintailsPluginFixture(3_100_000);
    const ttRaw = JSON.stringify(ttFixture);
    expect(ttRaw.length).toBeGreaterThan(3_000_000);
    expect(detectWorkshopImportKind('twintails.json', ttRaw)).toBe('plugin');

    const [plugin] = importTavernPluginText(ttRaw, 'twintails.json');
    expect(plugin.enabled).toBe(true);
    expect(plugin.scope).toBe('global');
    expect(plugin.buttons.map((b) => b.name)).toEqual(['⚙ 双马尾插件']);
    expect(plugin.detectedApis).toContain('TavernHelper');
    expect(plugin.detectedApis).toContain('generateRaw');
    expect(plugin.detectedApis).toContain('replaceScriptButtons');
    expect(plugin.sourceBytes).toBeGreaterThan(3_000_000);

    // Store offload via FilePort
    const storage = createMemoryStorage();
    const files = createMemoryFiles();
    const store = new TavernPluginStore(storage, files);
    await store.savePlugin(plugin);
    const reloaded = await store.listPlugins();
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0].scriptContent.length).toBe(plugin.scriptContent.length);
  });

  it('imports Eclipse, TRANS-AM, Clarté presets and standalone worldbook cleanly', () => {
    const ecl = parseTavernPresetJson(JSON.stringify(createEclipsePresetFixture()));
    expect(ecl.prompts).toHaveLength(204);
    expect(getPresetEmbeddedRegexScripts(ecl)).toHaveLength(43);
    expect(getPresetEmbeddedHelperScripts(ecl)).toHaveLength(13);

    const tam = parseTavernPresetJson(JSON.stringify(createTransAmPresetFixture()));
    expect(tam.prompts).toHaveLength(113);
    expect(getPresetEmbeddedRegexScripts(tam)).toHaveLength(24);
    expect(getPresetEmbeddedHelperScripts(tam)).toHaveLength(6);

    const clt = parseTavernPresetJson(JSON.stringify(createClartePresetFixture()));
    expect(clt.prompts).toHaveLength(163);
    expect(getPresetEmbeddedRegexScripts(clt)).toHaveLength(16);
    expect(getPresetEmbeddedHelperScripts(clt)).toHaveLength(3);

    const wb = parseWorldBookJson(JSON.stringify(createStandaloneWorldbookFixture()));
    expect(wb.entries).toHaveLength(2);
    expect(wb.entries[1].constant).toBe(true);
  });

  it('resolves remote GitHub repo, blob, and raw URLs accurately', () => {
    expect(resolveRemotePluginUrl('https://github.com/org/my-ext')).toEqual({
      kind: 'github-repo',
      fetchUrl: 'https://raw.githubusercontent.com/org/my-ext/main/manifest.json',
      fileName: 'my-ext-manifest.json',
    });
    expect(resolveRemotePluginUrl('https://github.com/org/repo/blob/dev/scripts/foo.json')).toEqual({
      kind: 'direct-file',
      fetchUrl: 'https://raw.githubusercontent.com/org/repo/dev/scripts/foo.json',
      fileName: 'foo.json',
    });
  });
});

describe('Stage 7E · SPreset post-processing & request body controls', () => {
  const sampleMsgs = [
    { role: 'system' as const, content: 'S1' },
    { role: 'assistant' as const, content: 'A1' },
    { role: 'system' as const, content: 'S2' },
    { role: 'user' as const, content: 'U1' },
    { role: 'user' as const, content: 'U2' },
  ];

  it('applies merge, semi, strict, single, ChatSquash, OutputPreprocessing, and FinalRequestProcessing', () => {
    expect(applyPromptPostProcessing(sampleMsgs, 'merge').map((m) => m.role)).toEqual([
      'system',
      'assistant',
      'system',
      'user',
    ]);
    expect(applyPromptPostProcessing(sampleMsgs, 'semi').map((m) => m.role)).toEqual([
      'system',
      'assistant',
      'user',
    ]);
    const strict = applyPromptPostProcessing(sampleMsgs, 'strict');
    expect(strict[0].role).toBe('system');
    expect(strict[1].role).toBe('user');
    expect(strict[2].role).toBe('assistant');
    expect(applyPromptPostProcessing(sampleMsgs, 'single')).toHaveLength(1);

    const squashed = applyChatSquash(sampleMsgs, {
      enabled: true,
      separator: ' | ',
      prefix: '<SYS>',
      suffix: '</SYS>',
      mergeAllToSystem: true,
    });
    expect(squashed).toHaveLength(1);
    expect(squashed[0].content.startsWith('<SYS>S1 | A1')).toBe(true);

    const cleaned = applyOutputPreprocessing('  <think>内部</think>正文内容  ', {
      present: true,
      macroNest: false,
      chatSquash: null,
      regexBindingScripts: [],
      outputPreprocessing: { enabled: true, stripThinkTags: true, trim: true, rules: [], regexScripts: [] },
      forcedPostProcessing: null,
      finalRequestProcessing: null,
      enabledFeatureKeys: ['OutputPreprocessing'],
      declaredFeatureKeys: ['OutputPreprocessing'],
      raw: {},
    });
    expect(cleaned).toBe('正文内容');

    const body = applyFinalRequestBodyProcessing(
      { model: 'm', messages: [], stream: true, seed: 42, top_k: 5 },
      { customExcludeBody: ['seed', 'model', 'messages'] },
    );
    expect(body).not.toHaveProperty('seed');
    expect(body.model).toBe('m');
    expect(body.messages).toEqual([]);

    const built = buildOpenAIRequestBody('m', [{ role: 'user', content: 'hi' }], { seed: 9, temperature: 0.7 }, undefined, undefined, ['seed']);
    expect(built).not.toHaveProperty('seed');
    expect(built.temperature).toBe(0.7);
  });

  it('wires preset SPreset post-processing inside layoutTavernMessages', () => {
    const meow = parseTavernPresetJson(JSON.stringify(createMeowssiahPresetFixture()));
    const layout = layoutTavernMessages(
      {
        preset: meow,
        history: [{ id: '1', role: 'user', name: '你', content: '你好', swipes: ['你好'], swipeIndex: 0, createdAt: 1 }],
        worldBooks: [],
        regexScripts: [],
      },
      { charName: '猫', userName: '你', localVars: {}, globalVars: {} },
      [],
    );
    expect(layout.spresetApplied?.macroNest).toBe(true);
    expect(layout.spresetApplied?.postProcessing).toBe('merge');
    expect(layout.spresetApplied?.presetRegexCount).toBe(9);
  });
});

describe('Stage 7E · XiaobaiX scheduled tasks & STscript', () => {
  it('supports taskjs extraction, trigger timing/interval, scaffold building, tagged var extraction, and store round-trip', async () => {
    const meow = parseTavernPresetJson(JSON.stringify(createMeowssiahPresetFixture()));
    const [task] = getPresetScheduledTasks(meow);
    expect(isTaskJsCommand(task.commands)).toBe(true);
    expect(extractTaskJsBody(task.commands)).toContain('sogon_ran');

    expect(
      shouldTriggerScheduledTask(task, { timing: 'after_ai', totalMessages: 4, userMessages: 2, assistantMessages: 2 }),
    ).toBe(true);
    expect(
      shouldTriggerScheduledTask(task, { timing: 'after_ai', totalMessages: 3, userMessages: 2, assistantMessages: 1 }),
    ).toBe(false);
    expect(
      shouldTriggerScheduledTask(
        task,
        { timing: 'after_ai', totalMessages: 4, userMessages: 2, assistantMessages: 2 },
        { ...DEFAULT_XIAOBAI_RUNTIME_PREFS, presetTaskOverrides: { [`${meow.id}:${task.id}`]: false } },
      ),
    ).toBe(false);

    const msgs = buildScheduledTaskMessages(task, {
      userName: '沈青',
      charName: '林晚',
      messages: [{ role: 'user', name: '沈青', content: '灯熄了。' }],
      localVars: { scene: JSON.stringify({ mood: '紧张' }) },
    });
    expect(msgs[0].content).toContain('灯熄了。');
    expect(msgs[0].content).toContain('紧张');

    const extracted = extractTaggedVariablesFromTaskOutput('[状态]戒备[/状态] [地点]渡口[/地点]', task);
    expect(extracted).toEqual({
      'Sogon 场景分析.状态': '戒备',
      'Sogon 场景分析.地点': '渡口',
    });

    const serialized = serializeScheduledTaskJson(task);
    const reparsed = parseScheduledTasksJson(serialized, 'global');
    expect(reparsed[0].name).toBe(task.name);

    const store = new ScheduledTaskStore(createMemoryStorage());
    await store.saveTask({ ...task, scope: 'global', id: 'g1' });
    expect((await store.listTasks())[0].id).toBe('g1');
  });

  it('executes piped STscript commands with {{pipe}} and branch variable updates', () => {
    expect(isSTScriptInput('/setvar key=mood happy | /echo {{pipe}}')).toBe(true);
    expect(isSTScriptInput('普通对白')).toBe(false);
    expect(splitSTScriptPipeline('/setvar key=a "x|y" | /echo {{pipe}}')).toHaveLength(2);

    const res = executeSTScript('/setvar key=score 10 | /addvar key=score 5 | /echo 当前={{pipe}}', {
      localVars: {},
      globalVars: {},
    });
    expect(res.localVars.score).toBe('15');
    expect(res.effects).toEqual([{ kind: 'echo', text: '当前=15' }]);
  });
});

describe('Stage 7E · Runtime scope isolation (pure global plugins vs preset-linked)', () => {
  it('keeps standalone plugins globally active across preset switches while auto-swapping preset-embedded assets', () => {
    const [twintails] = importTavernPluginText(JSON.stringify(createTwintailsPluginFixture()), 'twintails.json');
    const meow = parseTavernPresetJson(JSON.stringify(createMeowssiahPresetFixture()));

    const scopeMeow = computeActiveRuntimeScope({
      plugins: [twintails],
      activeGlobalPreset: meow,
      customTasks: [],
      xiaobaiPrefs: DEFAULT_XIAOBAI_RUNTIME_PREFS,
    });
    expect(scopeMeow.globalPlugins).toHaveLength(1);
    expect(scopeMeow.presetHelperScripts).toHaveLength(2);
    expect(scopeMeow.presetRegexScripts).toHaveLength(9);
    expect(scopeMeow.presetTasks).toHaveLength(1);
    expect(scopeMeow.registeredButtons.map((b) => b.name)).toEqual(['⚙ 双马尾插件', 'SPreset', '菜单']);

    const scopeDefault = computeActiveRuntimeScope({
      plugins: [twintails],
      activeGlobalPreset: DEFAULT_UNBOUND_PRESET,
      customTasks: [],
      xiaobaiPrefs: DEFAULT_XIAOBAI_RUNTIME_PREFS,
    });
    // Standalone global plugin stays active; preset-embedded assets cleanly detach!
    expect(scopeDefault.globalPlugins).toHaveLength(1);
    expect(scopeDefault.presetHelperScripts).toHaveLength(0);
    expect(scopeDefault.presetRegexScripts).toHaveLength(0);
    expect(scopeDefault.presetTasks).toHaveLength(0);
    expect(scopeDefault.registeredButtons.map((b) => b.name)).toEqual(['⚙ 双马尾插件']);
  });

  it('dispatches TavernHelper RPC with branch isolation and credential-free generate proxy', async () => {
    let branchAVars: Record<string, string> = { tag: 'A' };
    let branchBVars: Record<string, string> = { tag: 'B' };
    const getBranch = (): 'A' | 'B' => 'B';
    const messages: ChatTurnMessage[] = [
      { id: 'm1', role: 'assistant', name: '林晚', content: '开场', swipes: ['开场'], swipeIndex: 0, createdAt: 1 },
    ];
    let buttons = [{ name: '⚙ 双马尾插件', visible: true }];
    const generateSpy = vi.fn(async () => '代发结果');
    const toastSpy = vi.fn();

    const dispatch = createHostRpcDispatcher({
      getMessages: () => messages,
      setMessages: (next) => {
        messages.splice(0, messages.length, ...next);
      },
      getVariables: () => ({
        local: getBranch() === 'A' ? branchAVars : branchBVars,
        global: {},
      }),
      setVariables: (scope, next) => {
        if (scope === 'chat') {
          if (getBranch() === 'A') branchAVars = next;
          else branchBVars = next;
        }
      },
      getPresets: () => [DEFAULT_UNBOUND_PRESET],
      getActivePreset: () => DEFAULT_UNBOUND_PRESET,
      savePreset: () => {},
      getWorldBooks: () => [],
      saveWorldBook: () => {},
      getCharacterCard: () => null,
      getScriptButtons: () => buttons,
      setScriptButtons: (_sid, next) => {
        buttons = next;
      },
      triggerSlash: () => 'ok',
      toast: toastSpy,
      generate: generateSpy,
    });

    await dispatch({ reqId: '1', method: 'insertOrAssignVariables', args: [{ tt: 'yes' }, { type: 'chat' }] });
    expect(branchBVars.tt).toBe('yes');
    expect(branchAVars.tt).toBeUndefined();

    const genRes = await dispatch({ reqId: '2', method: 'generateRaw', args: [{ prompt: 'hi' }] });
    expect(genRes.ok).toBe(true);
    expect(genRes.result).toBe('代发结果');
    expect(generateSpy).toHaveBeenCalledTimes(1);

    await dispatch({ reqId: '3', method: 'appendInexistentScriptButtons', args: [[{ name: '新按钮', visible: true }]] });
    expect(buttons.map((b) => b.name)).toEqual(['⚙ 双马尾插件', '新按钮']);

    const bootstrap = buildTavernBridgeBootstrapScript({
      cardId: 'c1',
      initialVars: branchBVars,
      charName: '林晚',
      userName: '你',
    });
    expect(bootstrap).toContain('window.TavernHelper');
    expect(bootstrap).toContain('window.SillyTavern');
    expect(bootstrap).toContain('window.jQuery');
    expect(bootstrap).toContain('window.UnboundCardBridge');
    expect(bootstrap).not.toContain('apiKey');
  });

  it('reports missing dependencies on .jsonl chat import pre-check', () => {
    const raw = [
      JSON.stringify({
        character_name: '不存在的角色',
        user_name: '你',
        world_info: '缺失世界书',
        preset: '缺失预设',
        chat_metadata: { variables: { hp: '100' } },
      }),
      JSON.stringify({ name: '不存在的角色', is_user: false, mes: '你好' }),
    ].join('\n');
    const chat = parseChatJsonl(raw);
    const report = inspectChatJsonlDependencies(chat, {
      cards: [{ name: '另一个角色' }],
      worldBooks: [],
      presets: [DEFAULT_UNBOUND_PRESET],
    });
    expect(report.missingItems).toHaveLength(3);
    expect(report.warnings).toContain('缺失角色卡「不存在的角色」');
    expect(report.warnings).toContain('缺失世界书「缺失世界书」');
    expect(report.warnings).toContain('缺失预设「缺失预设」');
    expect(report.variableCount).toBe(1);
  });

  it('treats extension manifests honestly as manifestPendingScript, upgrades legacy records, and rewrites all 23+ SillyTavern host modules', async () => {
    const manifestJson = JSON.stringify({
      display_name: '酒馆助手',
      js: 'dist/index.js',
      css: 'dist/index.css',
      version: '4.13.2',
      author: 'KAKAA',
      homePage: 'https://github.com/N0VI028/JS-Slash-Runner',
    });
    const [imported] = importTavernPluginText(manifestJson, 'manifest.json');
    expect(imported.tier).toBe('manifestPendingScript');
    expect(pluginTierLabel(imported.tier)).toBe('待拉取扩展包');
    expect(imported.manifestVersion).toBe('4.13.2');
    expect(imported.manifestAuthor).toBe('KAKAA');
    expect(imported.unsupportedFeatures).toEqual([]);

    // Simulate legacy stored records previously classified as `desktopNodeOnly` or placeholder `builtinRuntime`
    for (const oldTier of ['desktopNodeOnly', 'builtinRuntime'] as const) {
      const legacy = {
        ...imported,
        tier: oldTier,
        builtinSuite: oldTier === 'builtinRuntime' ? ('tavern-helper' as const) : undefined,
        unsupportedFeatures: ['外部脚本入口: dist/index.js (若含远程 JS, 可粘贴直链导入)'],
        detectedApis: ['TavernHelper'],
      };
      const normalized = normalizeInstalledPlugin(legacy);
      expect(normalized.tier).toBe('manifestPendingScript');
      expect(normalized.builtinSuite).toBeUndefined();
      expect(normalized.unsupportedFeatures).toEqual([]);
      expect(normalized.manifestEntry).toBe('dist/index.js');
    }

    const storage = createMemoryStorage();
    const files = createMemoryFiles();
    const store = new TavernPluginStore(storage, files);
    await store.savePlugin({
      ...imported,
      tier: 'desktopNodeOnly',
      bundleFiles: { '../lib/jsoneditor.js': 'export const Mode = {};' },
    });
    const list = await store.listPlugins();
    expect(list[0].tier).toBe('manifestPendingScript');
    expect(list[0].bundleFiles?.['../lib/jsoneditor.js']).toBe('export const Mode = {};');

    // Rewriter handles static, dynamic, minified imports, and preserves sibling modules
    expect(canonicalizeHostModulePath('../../../../../script.js')).toBe('script.js');
    expect(canonicalizeHostModulePath('../../../../../scripts/extensions.js')).toBe('scripts/extensions.js');
    expect(canonicalizeHostModulePath('../../../../../scripts/extensions/regex/engine.js')).toBe('scripts/extensions/regex/engine.js');
    expect(canonicalizeHostModulePath('../../../../../scripts/slash-commands/SlashCommandParser.js')).toBe('scripts/slash-commands/SlashCommandParser.js');
    expect(canonicalizeHostModulePath('../../../../../scripts/macros/engine/MacroRegistry.js')).toBe('scripts/macros/engine/MacroRegistry.js');
    expect(canonicalizeHostModulePath('../lib/jsoneditor.js')).toBeNull();
    expect(canonicalizeHostModulePath('./localHelper.js')).toBeNull();
    expect(canonicalizeHostModulePath('${r.name}')).toBeNull();

    const minifiedSample =
      'import{eventSource as k,saveSettingsDebounced as Ae}from"../../../../../script.js";' +
      'import{extension_settings as ht}from"../../../../../scripts/extensions.js";' +
      'import{Mode as cn}from"../lib/jsoneditor.js";' +
      'const d=import(`../../../../../scripts/templates.js`);' +
      'const x=import(`${r.name}`);';

    expect(discoverRelativeImports(minifiedSample)).toEqual(['../lib/jsoneditor.js']);

    const rewritten = rewriteExtensionModuleSource(minifiedSample, {
      resolveSiblingUrl: (s) => (s === '../lib/jsoneditor.js' ? 'blob:sibling-1' : null),
    });
    expect(rewritten).toContain('const {eventSource: k,saveSettingsDebounced: Ae}=window.__stGetHostModule("script.js");');
    expect(rewritten).toContain('const {extension_settings: ht}=window.__stGetHostModule("scripts/extensions.js");');
    expect(rewritten).toContain('import {Mode as cn} from "blob:sibling-1";');
    expect(rewritten).toContain('Promise.resolve(window.__stGetHostModule("scripts/templates.js"))');
    expect(rewritten).toContain('import(`${r.name}`)');

    // Extension host runtime contains standard ST mount containers & all module shims, zero apiKey leakage
    expect(ST_EXTENSION_HOST_DOM_HTML).toContain('id="extensions_settings"');
    expect(ST_EXTENSION_HOST_DOM_HTML).toContain('id="extensions_settings2"');
    expect(ST_EXTENSION_HOST_DOM_HTML).toContain('id="extensionsMenu"');
    const bootstrap = buildStExtensionHostBootstrapScript({
      hostId: 'h1',
      extensionSettings: { demo: { enabled: true } },
      virtualStorage: { k: 'v' },
      bundleAssets: { 'i18n/en.json': '{}' },
      chatMessages: [],
      charName: '角色',
      userName: '你',
      presetName: '预设',
      worldBookNames: [],
      localVars: {},
      globalVars: {},
      colorScheme: 'light',
    });
    for (const mod of [
      'script.js',
      'scripts/utils.js',
      'scripts/i18n.js',
      'scripts/world-info.js',
      'scripts/extensions/regex/engine.js',
      'scripts/preset-manager.js',
      'scripts/extensions.js',
      'scripts/openai.js',
      'scripts/group-chats.js',
      'scripts/power-user.js',
      'scripts/macros.js',
      'scripts/macros/engine/MacroRegistry.js',
      'scripts/RossAscends-mods.js',
      'scripts/user.js',
      'scripts/authors-note.js',
      'scripts/PromptManager.js',
      'scripts/reasoning.js',
      'scripts/sse-stream.js',
      'scripts/personas.js',
      'scripts/slash-commands.js',
      'scripts/slash-commands/SlashCommandParser.js',
      'scripts/popup.js',
      'scripts/tokenizers.js',
      'scripts/templates.js',
    ]) {
      expect(bootstrap).toContain(`'${mod}'`);
    }
    expect(bootstrap).toContain('saveExtensionSettings');
    expect(bootstrap).toContain('/version');
    expect(bootstrap).toContain('pkgVersion');
    expect(bootstrap).toContain('proxyFetch');
    expect(bootstrap).toContain('savePreset');
    expect(bootstrap).toContain('loadWorldInfo');
    expect(bootstrap).toContain('saveWorldInfo');
    expect(bootstrap).toContain('Array.isArray(s)');
    expect(bootstrap).not.toContain('apiKey');

    // Literal hex/rgba SmartTheme vars (no var(--ub-...) indirection)
    const paperSmart = tokensToSmartThemeCssVars(BUILTIN_THEMES.paper);
    const inkSmart = tokensToSmartThemeCssVars(BUILTIN_THEMES['ink-night']);
    expect(paperSmart['--SmartThemeQuoteColor']).toMatch(/^#/);
    expect(paperSmart['--SmartThemeQuoteTextColor']).toMatch(/^#/);
    expect(inkSmart['--SmartThemeQuoteColor']).toMatch(/^#/);
    expect(inkSmart['--SmartThemeQuoteTextColor']).toMatch(/^#/);
  });

  it('bidirectionally syncs tavern_helper render settings and global script entries', () => {
    const basePrefs = normalizeXiaobaiRuntimePrefs({});
    expect(basePrefs.renderDepth).toBe(0);
    expect(basePrefs.ignoreHiddenFloors).toBe(false);
    expect(basePrefs.codeBlockCollapseMode).toBe('frontend_only');
    expect(basePrefs.allowStreamingHtmlRender).toBe(false);

    const [plugin] = importTavernPluginText(
      JSON.stringify(createTwintailsPluginFixture()),
      'twintails.json',
    );
    const seeded = seedTavernHelperExtensionSettings(
      { otherExt: { foo: 1 } },
      basePrefs,
      [plugin],
      DEFAULT_UNBOUND_PRESET,
    );
    expect((seeded.otherExt as { foo: number }).foo).toBe(1);
    const th = seeded.tavern_helper as Record<string, any>;
    expect(th.render.enabled).toBe(true);
    expect(th.render.depth).toBe(0);
    expect(th.render.collapse_code_block).toBe('frontend_only');
    expect(th.script.scripts).toHaveLength(1);
    expect(th.script.scripts[0].id).toBe(plugin.id);

    // Simulate user toggling render settings & adding a new script inside JS-Slash-Runner
    const mutated = {
      ...seeded,
      tavern_helper: {
        ...th,
        render: {
          enabled: false,
          depth: 3,
          depth_ignore_hidden: true,
          collapse_code_block: 'all',
          allow_streaming: true,
        },
        script: {
          ...th.script,
          enabled: { ...th.script.enabled, global: false },
          scripts: [
            ...th.script.scripts,
            {
              id: 'added_from_th',
              type: 'script',
              name: '新同步脚本',
              enabled: true,
              content: 'console.log("hi");',
              button: { enabled: true, buttons: [{ name: '测试按钮', visible: true }] },
            },
          ],
        },
      },
    };
    const delta = extractTavernHelperSyncDelta(mutated, basePrefs, [plugin]);
    expect(delta.prefsPatch).toEqual({
      inlineHtmlRenderEnabled: false,
      renderDepth: 3,
      ignoreHiddenFloors: true,
      codeBlockCollapseMode: 'all',
      allowStreamingHtmlRender: true,
      tavernHelperEnabled: false,
    });
    expect(delta.pluginsToUpsert.map((p) => p.id)).toEqual(['added_from_th']);
    expect(delta.pluginsToUpsert[0].buttons[0].name).toBe('测试按钮');
    expect(delta.pluginIdsToDelete).toEqual([]);

    // Simulate deletion inside JS-Slash-Runner
    const deleted = {
      ...mutated,
      tavern_helper: {
        ...mutated.tavern_helper,
        script: {
          ...mutated.tavern_helper.script,
          scripts: [],
        },
      },
    };
    const delDelta = extractTavernHelperSyncDelta(deleted, basePrefs, [plugin]);
    expect(delDelta.pluginIdsToDelete).toEqual([plugin.id]);
  });

  it('strips orphan closing tags and returns SillyTavern preset_names object map from getPresetList', () => {
    expect(stripOrphanClosingTags('</details>\n正文保留')).toBe('\n正文保留');
    expect(stripOrphanClosingTags('<details><summary>ok</summary>hi</details>')).toBe(
      '<details><summary>ok</summary>hi</details>',
    );
    const segs = extractTurnSegments('</details>\n\n<div class="card">内容</div>');
    expect(segs).toEqual([
      { kind: 'html-card', html: '<div class="card">内容</div>', label: '交互前端卡片（沙盒隔离）' },
    ]);

    const boot = buildStExtensionHostBootstrapScript({
      hostId: 'pm',
      extensionSettings: {},
      virtualStorage: {},
      bundleAssets: {},
      chatMessages: [],
      charName: '角色',
      userName: '你',
      presetName: 'Meowssiah-2.1.9-3',
      allPresetNames: ['默认预设', 'Meowssiah-2.1.9-3'],
      allPresetsRaw: [
        {
          name: 'Meowssiah-2.1.9-3',
          raw: { extensions: { tavern_helper: { scripts: [{ id: 's1', name: '菜单' }] } } },
        },
      ],
      worldBookNames: [],
      localVars: {},
      globalVars: {},
      colorScheme: 'light',
    });
    expect(boot).toContain('preset_names[pName] = pi');
    expect(boot).toContain('getCurrentPresetName');
    expect(boot).toContain('getPresetSettings');
    expect(boot).not.toContain('.fa-plus::before');
  });

  it('handles third-party manifest with companion JS/CSS, safe settings_schema, remote candidates, and TavernHelper prefs defaults', () => {
    const thirdPartyManifest = JSON.stringify({
      display_name: '第三方状态栏',
      js: 'dist/index.js',
      css: 'dist/index.css',
      settings_schema: {
        properties: {
          compactMode: { type: 'boolean', title: '紧凑模式' },
          theme: { type: 'string', title: '风格', enum: ['paper', 'ink'] },
          apiKey: { type: 'string', title: '密钥' },
          secretToken: { type: 'secret', title: '令牌' },
        },
      },
    });
    const [pending] = importTavernPluginText(thirdPartyManifest, 'manifest.json');
    expect(pending.tier).toBe('manifestPendingScript');
    expect(pending.settingsSchema?.map((f) => f.id)).toEqual(['compactMode', 'theme']);

    const [withAssets] = importTavernPluginText(
      thirdPartyManifest,
      'manifest.json',
      'https://raw.githubusercontent.com/org/bar/main/manifest.json',
      {
        scriptContent: 'TavernHelper.getVariables();',
        styleContent: '.bar { color: inherit; }',
      },
    );
    expect(withAssets.tier).toBe('scriptHostCompatible');
    expect(withAssets.detectedApis).toContain('TavernHelper');
    expect(withAssets.styleContent).toContain('.bar');

    expect(resolveRemotePluginCandidates('https://github.com/org/ext')).toEqual([
      {
        kind: 'github-repo',
        fetchUrl: 'https://raw.githubusercontent.com/org/ext/main/manifest.json',
        fileName: 'ext-manifest.json',
      },
      {
        kind: 'github-repo',
        fetchUrl: 'https://raw.githubusercontent.com/org/ext/master/manifest.json',
        fileName: 'ext-manifest.json',
      },
    ]);
    expect(resolveRemotePluginCandidates('https://github.com/org/ext/tree/dev/pkg')).toEqual([
      {
        kind: 'github-repo',
        fetchUrl: 'https://raw.githubusercontent.com/org/ext/dev/pkg/manifest.json',
        fileName: 'ext-manifest.json',
      },
    ]);
    expect(
      resolveRelativeAssetUrl(
        'https://raw.githubusercontent.com/org/ext/main/manifest.json',
        'dist/index.js',
      ),
    ).toBe('https://raw.githubusercontent.com/org/ext/main/dist/index.js');
    expect(
      resolveRelativeAssetUrl(
        'https://raw.githubusercontent.com/org/ext/main/manifest.json',
        '//evil.example/a.js',
      ),
    ).toBeNull();

    const migrated = normalizeXiaobaiRuntimePrefs({ masterEnabled: false });
    expect(migrated.masterEnabled).toBe(false);
    expect(migrated.tavernHelperEnabled).toBe(true);
    expect(migrated.allowExternalCdn).toBe(true);
    expect(migrated.showScriptButtonsBar).toBe(true);
    expect(migrated.verboseScriptLogs).toBe(false);

    const custom = normalizeXiaobaiRuntimePrefs({
      tavernHelperEnabled: false,
      allowExternalCdn: false,
      showScriptButtonsBar: false,
      verboseScriptLogs: true,
    });
    expect(custom.tavernHelperEnabled).toBe(false);
    expect(custom.allowExternalCdn).toBe(false);
    expect(custom.showScriptButtonsBar).toBe(false);
    expect(custom.verboseScriptLogs).toBe(true);
  });

  it('parses balanced prose <details><summary> disclosures separately from styled HTML cards', () => {
    const raw = [
      '前情提要。',
      '<details>',
      '<summary>背景剧情</summary>',
      '- 【大昌市灵异论坛】：音频帖刚刚离线。',
      '</details>',
      '',
      '```html',
      '<div class="oracle-panel"><style>.oracle-panel{}</style><p>请选择回应喵</p></div>',
      '```',
    ].join('\n');

    const segs = extractTurnSegments(raw);
    expect(segs).toHaveLength(2);
    expect(segs[0].kind).toBe('prose');
    expect(segs[1].kind).toBe('html-card');

    if (segs[0].kind === 'prose') {
      const parts = splitProseDetailsBlocks(segs[0].text);
      expect(parts).toEqual([
        { kind: 'text', text: '前情提要。\n' },
        {
          kind: 'details',
          summary: '背景剧情',
          body: '- 【大昌市灵异论坛】：音频帖刚刚离线。',
          defaultOpen: false,
        },
      ]);
    }

    // Plain prose <details> without card markup stays prose so StageText renders it natively
    const plainOnly = extractTurnSegments('<details open><summary>折叠提示</summary>正文内容</details>');
    expect(plainOnly).toHaveLength(1);
    expect(plainOnly[0].kind).toBe('prose');
    const plainParts = splitProseDetailsBlocks(plainOnly[0].kind === 'prose' ? plainOnly[0].text : '');
    expect(plainParts).toEqual([
      { kind: 'details', summary: '折叠提示', body: '正文内容', defaultOpen: true },
    ]);

    // Styled <details> containing <style>/<div> still becomes an isolated html-card
    const styledOnly = extractTurnSegments(
      '<details><style>.c{color:red}</style><div class="c">卡片</div></details>',
    );
    expect(styledOnly).toHaveLength(1);
    expect(styledOnly[0].kind).toBe('html-card');
  });

  it('exposes SillyTavern preset context, storage shims, getScriptId, and floating-panel controls in script host bootstrap', () => {
    const script = buildTavernBridgeBootstrapScript({
      cardId: 'host_7e',
      initialVars: { hp: '100' },
      initialLocalStorage: { CatGod_Oracle_UI: '{"theme":"light"}' },
      charName: '小猫',
      userName: '旅人',
      scriptId: 'catgod_menu',
    });
    expect(script).toContain('chatCompletionSettings: window.oai_settings');
    expect(script).toContain('saveSettingsDebounced: saveSettingsDebounced');
    expect(script).toContain('getPresetManager: function()');
    expect(script).toContain('window.getScriptId = function()');
    expect(script).toContain('sessionStorage');
    expect(script).toContain('unbound:preset-sync');
    expect(script).toContain('unbound:open-floating');
    expect(script).toContain('unbound:close-floating');
    expect(script).toContain('catgod-oracle:theme');
    expect(script).toContain('unbound:run-final-request');
    expect(script).toContain('unbound:run-output-preprocess');
    expect(script).toContain('tokenizers');
  });

  it('extracts SPreset scripts, strips directive markers, rewrites card parent access, and round-trips 3-way preset sync', async () => {
    const preset = parseTavernPresetJson(JSON.stringify(createMeowssiahPresetFixture()));
    const rawWithScripts = {
      ...preset.raw,
      extensions: {
        ...(preset.raw.extensions as Record<string, unknown>),
        SPreset: {
          FinalRequestProcessing: {
            enabled: true,
            script: 'async ({ request }) => request;',
          },
          OutputPreprocessing: {
            enabled: true,
            script: '({ buffer }) => ({ output: buffer.trim() });',
          },
        },
      },
    };
    const spCfg = getPresetSPresetConfig({ ...preset, raw: rawWithScripts });
    expect(spCfg.finalRequestProcessing?.script).toBe('async ({ request }) => request;');
    expect(spCfg.outputPreprocessing?.script).toBe('({ buffer }) => ({ output: buffer.trim() });');

    expect(stripDirectiveMarkers('前文<<<|catgodml|menu:文风:电影>>>后文<<<|catgodml|enableMenu>>>')).toBe('前文后文');

    const cardHtml = '<div data-top="window.top">window.parent</div><script>const x = window.top.localStorage; const y = window.parent.document; const z = mywindow.top;</script>';
    const rewritten = rewriteCardParentAccess(cardHtml);
    expect(rewritten).toContain('<div data-top="window.top">window.parent</div>');
    expect(rewritten).toContain('window.__ubTop.localStorage');
    expect(rewritten).toContain('window.__ubParent.document');
    expect(rewritten).toContain('mywindow.top');

    // 3-way sync: Workshop togglePresetPromptOrder -> currentPresetFields().prompt_order reflects immediately
    const firstId = preset.order[0].identifier;
    const initialEnabled = preset.order[0].enabled;
    const toggled = togglePresetPromptOrder(preset, firstId);
    const exported = currentPresetFields(toggled);
    const groups = exported.prompt_order as Array<{ character_id: number; order: Array<{ identifier: string; enabled: boolean }> }>;
    const activeGroup = groups.find((g) => g.character_id === 100001) ?? groups[groups.length - 1];
    expect(activeGroup.order.find((o) => o.identifier === firstId)?.enabled).toBe(!initialEnabled);

    // Reverse sync: script host replacePreset -> updates preset.order AND preserves raw.extensions
    let saved = toggled;
    const dispatch = createHostRpcDispatcher({
      getMessages: () => [],
      setMessages: () => {},
      getVariables: () => ({ local: {}, global: {} }),
      setVariables: () => {},
      getPresets: () => [saved],
      getActivePreset: () => saved,
      savePreset: (next) => {
        saved = next;
      },
      getWorldBooks: () => [],
      saveWorldBook: () => {},
      getCharacterCard: () => null,
      getScriptButtons: () => [],
      setScriptButtons: () => {},
      triggerSlash: () => '',
      toast: () => {},
      generate: async () => '',
    });
    const flippedGroups = groups.map((g) => ({
      ...g,
      order: g.order.map((o) => (o.identifier === firstId ? { ...o, enabled: initialEnabled } : o)),
    }));
    const reply = await dispatch({
      reqId: 'rp1',
      method: 'replacePreset',
      args: [saved.name, { prompts: exported.prompts, prompt_order: flippedGroups }],
    });
    expect(reply.ok).toBe(true);
    expect(saved.order.find((o) => o.identifier === firstId)?.enabled).toBe(initialEnabled);
    expect(saved.raw.extensions).toBeDefined();
  });

  it('bundles adjacent <style>/<script> with inline HTML cards, rewrites script parent/top, and provides IndexedDB + prompt-ready hooks', () => {
    const styledBlock = '<style>.hud{color:#fff}</style>\n<div class="hud">HP 100</div>\n<script>void 0;</script>';
    const segs = extractTurnSegments('叙述文字。\n' + styledBlock);
    expect(segs).toHaveLength(2);
    expect(segs[0].kind).toBe('prose');
    expect(segs[1].kind).toBe('html-card');
    if (segs[1].kind === 'html-card') {
      expect(segs[1].html).toContain('<style>.hud{color:#fff}</style>');
      expect(segs[1].html).toContain('<div class="hud">HP 100</div>');
      expect(segs[1].html).toContain('<script>void 0;</script>');
    }

    const mixed = extractTurnSegments(
      '前文\n```html\n<div class="a">A</div>\n```\n中间\n<style>.b{}</style><div class="b">B</div>',
    );
    expect(mixed.filter((s) => s.kind === 'html-card')).toHaveLength(2);

    const rewrittenScript = rewriteScriptParentAccess(
      'const a = window.parent.document; const b = window.top.toastr; const c = mywindow.parent;',
    );
    expect(rewrittenScript).toBe(
      'const a = window.document; const b = window.toastr; const c = mywindow.parent;',
    );

    const boot = buildTavernBridgeBootstrapScript({
      cardId: 'uni_host',
      initialVars: {},
    });
    expect(boot).toContain('CHAT_COMPLETION_PROMPT_READY');
    expect(boot).toContain('GENERATION_AFTER_COMMANDS');
    expect(boot).toContain('setExtensionPrompt');
    expect(boot).toContain('fakeIdb');
    expect(boot).toContain('unbound:run-prompt-ready');
  });

  it('supports same-window parent redefinition, top-level SillyTavern getters, and virtual /api/backends fetch intercept + SSE replay', () => {
    const rewritten = rewriteScriptParentAccess(
      'const a = window.parent; const b = globalThis.top; const c = self.top; const d = self.parent;',
    );
    expect(rewritten).toBe(
      'const a = window; const b = window; const c = window; const d = window;',
    );

    const scriptHostBoot = buildTavernBridgeBootstrapScript({
      cardId: 'fetch_host',
      initialVars: {},
      redefineWindowParent: true,
    });
    expect(scriptHostBoot).toContain("Object.defineProperty(window, 'parent'");
    expect(scriptHostBoot).toContain('__ubPostHost');
    expect(scriptHostBoot).not.toContain('window.__ubHostParent =');
    expect(scriptHostBoot).toContain('get extensionSettings()');
    expect(scriptHostBoot).toContain('unbound:run-fetch-intercept');
    expect(scriptHostBoot).toContain('unbound:fetch-stream-chunk');
    expect(scriptHostBoot).toContain('unbound:fetch-stream-end');
    expect(scriptHostBoot).toContain('chat-completions|text-completions');
    expect(scriptHostBoot).toContain('chat-completions\\/status');
    expect(scriptHostBoot).not.toContain('apiKey');

    const cardBoot = buildTavernBridgeBootstrapScript({
      cardId: 'card_host',
      initialVars: {},
      virtualParentBridge: true,
      redefineWindowParent: false,
    });
    expect(cardBoot).toContain('if (false) {');
  });

  it('exposes ToolDefinition.toFunctionOpenAI, eventMakeLast, full SillyTavern context fields, and TavernHelper parity helpers', async () => {
    const boot = buildTavernBridgeBootstrapScript({
      cardId: 'parity_host',
      initialVars: {},
      redefineWindowParent: true,
    });
    for (const token of [
      'toFunctionOpenAI',
      'eventMakeLast',
      'eventEmitAndWait',
      'substitudeMacros',
      'injectPrompts',
      'uninjectPrompts',
      'getTavernRegexes',
      'getModelList',
      'getCharWorldbookNames',
      'getCurrentCharPrimaryLorebook',
      'getLastMessageId',
      'getLoadedPresetName',
      'refreshOneMessage',
      'stopAllGeneration',
      'getRequestHeaders',
      'characters:',
      'substituteParamsExtended',
      'addOneMessage',
      'streamingProcessor',
    ]) {
      expect(boot).toContain(token);
    }

    const dispatch = createHostRpcDispatcher({
      getMessages: () => [],
      setMessages: () => {},
      getVariables: () => ({ local: {}, global: {} }),
      setVariables: () => {},
      getPresets: () => [DEFAULT_UNBOUND_PRESET],
      getActivePreset: () => DEFAULT_UNBOUND_PRESET,
      savePreset: () => {},
      getWorldBooks: () => [],
      saveWorldBook: () => {},
      getCharacterCard: () => null,
      getRegexScripts: () => [],
      getModelList: () => ['gpt-4o-mock'],
      getScriptButtons: () => [],
      setScriptButtons: () => {},
      triggerSlash: () => '',
      toast: () => {},
      generate: async () => '',
    });
    const rx = await dispatch({ reqId: 'r1', method: 'getTavernRegexes', args: [] });
    expect(rx.ok).toBe(true);
    expect(rx.result).toEqual([]);
    const ml = await dispatch({ reqId: 'm1', method: 'getModelList', args: [] });
    expect(ml.ok).toBe(true);
    expect(ml.result).toEqual(['gpt-4o-mock']);
  });

  it('clears virtualTextarea and UB_DRAFT_TEXT immediately inside virtualSendBtn.click after unbound:send-draft', () => {
    const boot = buildTavernBridgeBootstrapScript({
      cardId: 'card_draft_reset',
      initialVars: {},
      redefineWindowParent: true,
    });
    const sendIdx = boot.indexOf('var virtualSendBtn = {');
    expect(sendIdx).toBeGreaterThan(-1);
    const snippet = boot.slice(sendIdx, sendIdx + 500);
    expect(snippet).toContain("type: 'unbound:send-draft'");
    expect(snippet).toContain("virtualTextarea.value = '';");
    expect(snippet).toContain("UB_DRAFT_TEXT = '';");
    expect(snippet.indexOf("unbound:send-draft")).toBeLessThan(
      snippet.indexOf("virtualTextarea.value = '';"),
    );
  });
});
