/**
 * Sanitized structural fixtures mirroring the real-world SillyTavern ecosystem
 * baselines documented in `docs/STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md` Section 3.
 *
 * ZERO personal dialogue, ZERO real API keys/URLs — pure structural compatibility fixtures.
 */

function makePrompts(count: number, extraContent?: (i: number) => string) {
  const prompts: Array<Record<string, unknown>> = [
    {
      identifier: 'main',
      name: '主系统提示',
      role: 'system',
      content: '{{// 核心注释会被清除}}你是互动叙事引擎。{{trim}}\n{{lastUserMessage}}',
      enabled: true,
    },
    { identifier: 'worldInfoBefore', name: '世界书（前）', role: 'system', marker: true, content: '', enabled: true },
    { identifier: 'charDescription', name: '角色设定', role: 'system', marker: true, content: '', enabled: true },
    { identifier: 'worldInfoAfter', name: '世界书（后）', role: 'system', marker: true, content: '', enabled: true },
    { identifier: 'chatHistory', name: '对话历史', role: 'system', marker: true, content: '', enabled: true },
  ];
  for (let i = prompts.length; i < count; i += 1) {
    prompts.push({
      identifier: `slot_${i}`,
      name: `叙事条目 ${i}`,
      role: i % 5 === 0 ? 'user' : 'system',
      content: extraContent ? extraContent(i) : `条目 ${i} 占位说明。`,
      enabled: i < 12,
      injection_position: i % 7 === 0 ? 1 : 0,
      injection_depth: i % 7 === 0 ? 2 : 4,
      injection_order: 100 + i,
    });
  }
  return prompts;
}

function makeRegexScripts(total: number, htmlCount: number, prefix: string) {
  return Array.from({ length: total }, (_, i) => {
    const isHtml = i < htmlCount;
    return {
      id: `${prefix}_rx_${i}`,
      scriptName: isHtml ? `${prefix} 卡片样式 #${i}` : `${prefix} 文本规则 #${i}`,
      findRegex: isHtml ? `/\\[${prefix}_card_${i}\\]([\\s\\S]*?)\\[\\/${prefix}_card_${i}\\]/g` : `/\\{\\{noop_${prefix}_${i}\\}\\}/g`,
      replaceString: isHtml
        ? `<div class="st-card-${prefix}" data-card="${i}"><strong>状态栏</strong><p>$1</p></div>`
        : '',
      trimStrings: [],
      placement: [2],
      disabled: false,
      markdownOnly: isHtml,
      promptOnly: !isHtml,
      runOnEdit: false,
      substituteRegex: 0,
      minDepth: null,
      maxDepth: null,
    };
  });
}

function makeHelperScripts(names: string[], prefix: string) {
  return names.map((name, i) => ({
    id: `${prefix}_helper_${i}`,
    type: 'script',
    name,
    enabled: true,
    button: {
      enabled: true,
      buttons: [{ name, visible: true }],
    },
    content: [
      `eventOn(getButtonEvent(${JSON.stringify(name)}), async function () {`,
      `  const cur = await getVariables({ type: 'chat' });`,
      `  await replaceVariables({ ...cur, ${prefix}_clicked: 'yes', ${prefix}_btn: ${JSON.stringify(name)} }, { type: 'chat' });`,
      `  if (typeof toastr !== 'undefined') toastr.success('已执行 ${name}');`,
      `});`,
    ].join('\n'),
  }));
}

/** Meowssiah-2.1.9-3 (小猫神域): prompt_order[0]=100000 xiaobai_ext, prompt_order[1]=100001 (54 items), SPreset 10 flags, 8 regex (4 HTML), 2 scripts */
export function createMeowssiahPresetFixture() {
  const prompts = makePrompts(54);
  const order = prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled }));
  return {
    name: 'Meowssiah-2.1.9-3',
    temperature: 0.9,
    top_p: 0.95,
    prompt_order: [
      {
        character_id: 100000,
        order: [{ identifier: 'main', enabled: true }],
        xiaobai_ext: {
          regexBindings: [
            {
              id: 'meow_xb_rx_0',
              scriptName: '小猫小白X绑定正则',
              findRegex: '/<cat_note>([\\s\\S]*?)<\\/cat_note>/g',
              replaceString: '<div class="cat-note"><em>$1</em></div>',
              placement: [2],
              markdownOnly: true,
              promptOnly: false,
              disabled: false,
            },
          ],
          scheduledTasks: [
            {
              id: 'meow_sogon_task',
              name: 'Sogon 场景分析',
              commands: '<<taskjs>>await insertOrAssignVariables({ sogon_ran: "1" }); return "sogon-ok";</taskjs>>',
              interval: 2,
              floorType: 'assistant',
              triggerTiming: 'after_ai',
              disabled: false,
              buttonActivated: false,
              x: {
                LittleWhiteBox: {
                  autoEnabled: true,
                  tpl: {
                    scaffold: [{ role: 'system', text: '分析最近幕次：{$historyN} / {{xbgetvar::scene.mood}}' }],
                    includeWorldInfo: true,
                  },
                },
              },
            },
          ],
        },
      },
      {
        character_id: 100001,
        order,
      },
    ],
    prompts,
    extensions: {
      SPreset: {
        MacroNest: true,
        ChatSquash: { enabled: false, separator: '\n\n', prefix_system: '', suffix_system: '' },
        RegexBinding: { enabled: true, regexes: [] },
        OutputPreprocessing: { enabled: true, stripThinkTags: true, trim: true, rules: [] },
        ForcedPostProcessing: { enabled: true, mode: 'merge' },
        FinalRequestProcessing: { enabled: true, exclude_keys: ['seed'] },
        PresetCache: true,
        ContextTrim: true,
        SmartRole: true,
        AutoFormat: true,
      },
      regex_scripts: makeRegexScripts(8, 4, 'meow'),
      tavern_helper: {
        scripts: makeHelperScripts(['SPreset', '菜单'], 'meow'),
      },
    },
  };
}

/** Twintails (-_v5.5.16.json): standalone JS-Slash-Runner script package, optional padding to 3.1 MB */
export function createTwintailsPluginFixture(padBytes = 0) {
  const coreScript = [
    `// Twintails-compatible standalone plugin fixture`,
    `const __TT_BTN = '⚙ 双马尾插件';`,
    `if (typeof appendInexistentScriptButtons === 'function') {`,
    `  appendInexistentScriptButtons([{ name: __TT_BTN, visible: true }]);`,
    `}`,
    `eventOn(getButtonEvent(__TT_BTN), async function () {`,
    `  const ctx = SillyTavern.getContext();`,
    `  const msgs = await TavernHelper.getChatMessages('0-5');`,
    `  const vars = await TavernHelper.getVariables({ type: 'chat' });`,
    `  const preset = await TavernHelper.getPreset('in_use');`,
    `  const btns = await TavernHelper.getScriptButtons();`,
    `  const reply = await TavernHelper.generateRaw({ prompt: '双马尾状态检测' });`,
    `  await TavernHelper.replaceVariables({ ...vars, tt_active: 'true', tt_preset: preset ? preset.name : 'none', tt_msgs: String(msgs.length), tt_btns: String(btns.length), tt_gen: String(reply) }, { type: 'chat' });`,
    `  await TavernHelper.replaceScriptButtons([{ name: __TT_BTN, visible: true }, { name: '双马尾面板', visible: true }]);`,
    `  toastr.success('双马尾已连接：' + (ctx.name2 || '叙事者'));`,
    `});`,
  ].join('\n');

  const pad = padBytes > coreScript.length ? `\n/*${'T'.repeat(padBytes - coreScript.length)}*/` : '';
  return {
    id: 'twintails_v5_fixture',
    type: 'script',
    name: '双马尾插件 (v5.5.16 夹具)',
    enabled: true,
    info: '独立 JS-Slash-Runner 脚本包夹具，支持全局启停与按钮注册。',
    button: {
      enabled: true,
      buttons: [{ name: '⚙ 双马尾插件', visible: true }],
    },
    data: { version: '5.5.16', theme: 'auto' },
    content: coreScript + pad,
  };
}

/** _Gemini_4N.json: 163 prompts, 30 regex (14 HTML), 9 helper scripts, SPreset, setvar & random */
export function createGemini4NPresetFixture() {
  const prompts = makePrompts(163, (i) =>
    `{{setvar::g4n_flag_${i % 5}::on}}{{random::幽静::紧绷::明朗}} 第 ${i} 段指引。`,
  );
  return {
    name: 'Gemini_4N_Fixture',
    temperature: 1.0,
    prompts,
    prompt_order: [{ character_id: 100001, order: prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled })) }],
    extensions: {
      SPreset: { MacroNest: true, ForcedPostProcessing: { enabled: false, mode: '' } },
      regex_scripts: makeRegexScripts(30, 14, 'g4n'),
      tavern_helper: { scripts: makeHelperScripts(Array.from({ length: 9 }, (_, i) => `G4N工具${i}`), 'g4n') },
    },
  };
}

/** Eclipse_v4.2.1.json: 204 prompts, 43 regex (21 HTML), 13 helper scripts, SPreset, baibaiToolkit */
export function createEclipsePresetFixture() {
  const prompts = makePrompts(204);
  return {
    name: 'Eclipse_v4.2.1_Fixture',
    temperature: 0.85,
    prompts,
    prompt_order: [{ character_id: 100001, order: prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled })) }],
    extensions: {
      SPreset: { MacroNest: true },
      baibaiToolkit: { enabled: true, modules: ['status', 'log'] },
      regex_scripts: makeRegexScripts(43, 21, 'ecl'),
      tavern_helper: { scripts: makeHelperScripts(Array.from({ length: 13 }, (_, i) => `Eclipse模块${i}`), 'ecl') },
    },
  };
}

/** TRANS-AM-v1.5.1.16.json: 113 prompts, 24 regex (10 HTML), 6 helper scripts, baibaiToolkit, transam_console */
export function createTransAmPresetFixture() {
  const prompts = makePrompts(113, (i) => `类型={{lastGenerationType}} 骰={{roll::1d6}} #${i}`);
  return {
    name: 'TRANS-AM-v1.5.1.16_Fixture',
    temperature: 0.8,
    prompts,
    prompt_order: [{ character_id: 100001, order: prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled })) }],
    extensions: {
      baibaiToolkit: { enabled: true },
      transam_console: { theme: 'amber', visible: true },
      regex_scripts: makeRegexScripts(24, 10, 'tam'),
      tavern_helper: { scripts: makeHelperScripts(Array.from({ length: 6 }, (_, i) => `TransAM面板${i}`), 'tam') },
    },
  };
}

/** 我即浪潮-1214-Clarté.json: 163 prompts, 16 regex (10 HTML), 3 helper scripts, multiline setvar */
export function createClartePresetFixture() {
  const prompts = makePrompts(163, (i) => `{{setvar::clarte_${i % 3}::第一行\n第二行}} 浪潮提示 ${i}`);
  return {
    name: 'Clarte_1214_Fixture',
    temperature: 0.92,
    prompts,
    prompt_order: [{ character_id: 100001, order: prompts.map((p) => ({ identifier: p.identifier, enabled: p.enabled })) }],
    extensions: {
      SPreset: { MacroNest: true },
      baibaiToolkit: { enabled: true },
      regex_scripts: makeRegexScripts(16, 10, 'clt'),
      tavern_helper: { scripts: makeHelperScripts(['浪潮控制台', '文风切变', '状态卡'], 'clt') },
    },
  };
}

/** Standalone worldbook JSON fixture (top-level entries) */
export function createStandaloneWorldbookFixture() {
  return {
    name: 'xixiNSFW-v5-fixture',
    scan_depth: 6,
    entries: {
      '0': { uid: 0, key: ['旧港', '栈道'], content: '旧港栈道每逢夜潮涨至石阶第三级。', constant: false, disable: false, order: 100, position: 0 },
      '1': { uid: 1, key: [], content: '世界基调：克制写实，细节可感。', constant: true, disable: false, order: 10, position: 0 },
    },
  };
}
