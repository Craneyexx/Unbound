import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  applyRegexPipeline,
  normalizeRegexScript,
  parseRegexScriptsJson,
  regexPatternError,
  REGEX_PLACEMENT as target,
  serializeRegexScriptsJson,
  traceRegexPipeline,
  type RegexExecutionOptions,
  type TavernRegexScript,
} from '@core/tavern/regexPipeline.js';
import { parseChatJsonl, serializeChatJsonl } from '@core/tavern/chatJsonl.js';
import { DEFAULT_UNBOUND_PRESET } from '@core/tavern/preset.js';
import { parseWorldBookObject } from '@core/tavern/worldBook.js';
import { assembleTheaterPrompt } from '@core/theater/promptAssembler.js';
import type { TheaterSession } from '@core/theater/sessionStore.js';
import { ThemeProvider } from '@app/ThemeProvider.js';
import { displayReasoning, displayTurn, StageText } from '@ui/theater/StageText.js';

const display: RegexExecutionOptions = { mode: 'display', placement: target.AI_OUTPUT, depth: 0 };
function rule(overrides: Partial<TavernRegexScript> = {}) {
  return normalizeRegexScript(
    { scriptName: '夜航', findRegex: '/雾/g', replaceString: '雪', ...overrides },
    'test-rule',
  );
}

describe('工坊 · 正则文件', () => {
  it('round-trips edited fields and nested extensions without secrets or internal ordering', () => {
    const [source] = parseRegexScriptsJson(
      '\uFEFF{"id":"rx","scriptName":"旧名","findRegex":"雨","secret":"HIDE",' +
        '"__proto__":{"kept":true},"extensions":{"api_key":"HIDE","future":{"palette":["墨",9]}}}',
    );
    expect(JSON.stringify(source)).not.toContain('HIDE');
    const draft = {
      ...source,
      workshopOrder: 3,
      scriptName: '修订后的规则',
      findRegex: '/{{char}}说：(.*)/gu',
      replaceString: '「$1」',
      placement: [1, 2, 5, 6, 23],
      trimStrings: ['所有', '　', '\n', ','],
      disabled: true,
      markdownOnly: true,
      promptOnly: true,
      runOnEdit: true,
      substituteRegex: 2,
      minDepth: 0,
      maxDepth: 12000,
      raw: { ...source.raw, nested: [{ authorization: 'HIDE', retained: true }] },
    };
    const exported = serializeRegexScriptsJson(draft);
    expect(exported).not.toMatch(/HIDE|workshopOrder|旧名/);
    const raw = JSON.parse(exported);
    expect(Object.keys(raw)).toContain('__proto__');
    expect(raw.__proto__).toEqual({ kept: true });
    expect(raw.extensions).toEqual({ future: { palette: ['墨', 9] } });
    expect(raw.nested).toEqual([{ retained: true }]);
    expect(raw).not.toHaveProperty('raw');
    const [copy] = parseRegexScriptsJson(exported);
    expect(copy).toEqual({ ...draft, raw, workshopOrder: undefined });
  });

  it('keeps array order, empty scope and zero values, including an incomplete rule for repair', () => {
    const scripts = parseRegexScriptsJson(
      JSON.stringify([
        { findRegex: '', id: 'a', placement: [], minDepth: '', maxDepth: null },
        { findRegex: '雾', id: 'b', placement: ['1', 2, 5, '6'], maxDepth: '0', disabled: 'true' },
        { findRegex: '/(?<name>.*)/s', id: 'c', runOnEdit: 1, trimStrings: '昨日\r\n今晚' },
      ]),
    );
    expect(scripts[0]).toMatchObject({ placement: [], minDepth: null, maxDepth: null });
    expect(scripts[1]).toMatchObject({ placement: [1, 2, 5, 6], maxDepth: 0, disabled: true });
    expect(scripts[2]).toMatchObject({ runOnEdit: true, trimStrings: ['昨日', '今晚'] });
    const copy = parseRegexScriptsJson(serializeRegexScriptsJson(scripts));
    expect(copy.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect(copy[0].placement).toEqual([]);
    expect(copy[0].findRegex).toBe('');
    expect(copy[1].maxDepth).toBe(0);
  });

  it('honours first-match expressions, explicit flags and the older local workshop defaults', () => {
    const imported = rule({ findRegex: '雾' });
    expect(applyRegexPipeline('雾雾', [imported], display)).toBe('雪雾');
    expect(applyRegexPipeline('雾雾', [rule({ findRegex: '/雾/' })], display)).toBe('雪雾');
    const legacy = { ...imported, raw: {} };
    expect(applyRegexPipeline('雾雾', [legacy], display)).toBe('雪雪');
    const restored = parseRegexScriptsJson(serializeRegexScriptsJson(legacy));
    expect(applyRegexPipeline('雾雾', restored, display)).toBe('雪雪');
    const sticky = rule({ findRegex: '/雾/y' });
    expect(applyRegexPipeline('雾', [sticky], display)).toBe('雪');
    expect(applyRegexPipeline('雾', [sticky], display)).toBe('雪');
  });
});

describe('工坊 · 同一条管线用于真实执行和本机试算', () => {
  it('reports UTF-16 ranges for adjacent Unicode replacements, deletions and insertions', () => {
    const scripts = [
      rule({ replaceString: '蓝灯' }),
      rule({ findRegex: '/蓝/g', replaceString: '' }),
      rule({ findRegex: '/(?=灯)/g', replaceString: '一盏' }),
    ];
    const trace = traceRegexPipeline('🌙雾雾', scripts, display);
    expect(trace.finalOutput).toBe('🌙一盏灯一盏灯');
    expect(applyRegexPipeline('🌙雾雾', scripts, display)).toBe(trace.finalOutput);
    const [expand, remove, insert] = trace.steps;
    expect(expand.changes).toEqual([
      { beforeStart: 2, beforeEnd: 3, afterStart: 2, afterEnd: 4 },
      { beforeStart: 3, beforeEnd: 4, afterStart: 4, afterEnd: 6 },
    ]);
    expect(remove.before).toBe(expand.after);
    expect(remove.changes[1]).toEqual({ beforeStart: 4, beforeEnd: 5, afterStart: 3, afterEnd: 3 });
    expect(insert.before).toBe(remove.after);
    expect(insert.changes[1]).toEqual({ beforeStart: 3, beforeEnd: 3, afterStart: 5, afterEnd: 7 });
  });

  it('distinguishes unchanged hits from misses and isolates invalid patterns before the next step', () => {
    const scripts = [
      rule({ replaceString: '{{MATCH}}' }),
      rule({ findRegex: '晴' }),
      rule({ findRegex: '/[/g' }),
      rule({ findRegex: '/雾/gg' }),
      rule(),
    ];
    const { steps, finalOutput } = traceRegexPipeline('雾', scripts, display);
    expect(steps.map((s) => s.status)).toEqual([
      'matched',
      'no-match',
      'invalid-regex',
      'invalid-regex',
      'matched',
    ]);
    expect(steps[0].reason).toContain('相同');
    expect(steps[0].changes).toHaveLength(1);
    expect(steps.slice(1, 4).every((step) => !step.changes.length)).toBe(true);
    expect(finalOutput).toBe('雪');
    expect(regexPatternError('')).toBeTruthy();
    expect(regexPatternError('/[/g')).toBeTruthy();
    expect(regexPatternError('/{{char}}/gu', 2)).toBeNull();
  });

  it('skips disabled, empty, unrelated, stage-only and out-of-depth rules with specific reasons', () => {
    const scripts = [
      rule({ disabled: true }),
      rule({ findRegex: '' }),
      rule({ placement: [target.USER_INPUT, target.WORLD_INFO, target.REASONING] }),
      rule({ promptOnly: true }),
      rule({ minDepth: 3 }),
      rule({ maxDepth: 1 }),
      rule({ minDepth: 2, maxDepth: 2 }),
    ];
    const { steps, finalOutput } = traceRegexPipeline('雾', scripts, { ...display, depth: 2 });
    for (const step of steps.slice(0, 6)) {
      expect(step).toMatchObject({ status: 'skipped', before: '雾', after: '雾', changes: [] });
    }
    expect(steps.slice(0, 6).map((s) => s.reason)).toEqual([
      '已停用',
      '正则为空',
      '作用域不匹配',
      '仅限提示词管线',
      '深度 2 < minDepth 3',
      '深度 2 > maxDepth 1',
    ]);
    expect(finalOutput).toBe('雪');
    expect(applyRegexPipeline('雾', [rule({ maxDepth: -1 })], { ...display, depth: 999 })).toBe(
      '雪',
    );
    const result = traceRegexPipeline('雾', [rule({ markdownOnly: true })], {
      ...display,
      mode: 'prompt',
    });
    expect(result.steps[0].reason).toContain('仅限显示');
    expect(result.finalOutput).toBe('雾');
  });

  it.each([
    [true, true, '雪', '雪'],
    [true, false, '雪', '雾'],
    [false, true, '雾', '雪'],
    [false, false, '雪', '雪'],
  ] as const)(
    'resolves markdownOnly=%s and promptOnly=%s',
    (markdownOnly, promptOnly, shown, sent) => {
      const scripts = [rule({ markdownOnly, promptOnly })];
      expect(applyRegexPipeline('雾', scripts, display)).toBe(shown);
      expect(applyRegexPipeline('雾', scripts, { ...display, mode: 'prompt' })).toBe(sent);
    },
  );

  it('applies trims to full, numbered and named captures without re-parsing captured tokens', () => {
    const script = rule({
      findRegex: '/\\[(?<subject>[^\\]]+)\\]/g',
      replaceString: '$0 {{match}} $1 $<subject> $<unknown>$2$3$4',
      trimStrings: ['霜', '{{user}}'],
    });
    const options = {
      ...display,
      expandMacros: (t: string) => (t === '{{user}}' ? '雨' : 'unexpected'),
    };
    const sample = '门外[霜雨$1{{user}}]灯下';
    const trace = traceRegexPipeline(sample, [script], options);
    const raw = '$1{{user}}';
    expect(trace.finalOutput).toBe('门外[' + raw + '] [' + raw + '] ' + raw + ' ' + raw + ' 灯下');
    expect(trace.steps[0].changes[0].beforeStart).toBe(2);
    const missing = rule({ findRegex: '雾', replaceString: '[$1$2$3]' });
    expect(applyRegexPipeline('前雾后', [missing], display)).toBe('前[]后');
  });

  it('escapes only substituted text, preserves author syntax and treats macro values literally', () => {
    const escaped = rule({
      findRegex: '/^{{char}}：(.*)$/gu',
      replaceString: '{{user}}：「$1」',
      substituteRegex: 2,
    });
    const name = '阿+宁/(三)[四]{五}|$^.*?\\-';
    const options = {
      ...display,
      expandMacros: (t: string) => (t === '{{char}}' ? name : '$1{{char}}'),
    };
    expect(applyRegexPipeline(name + '：起雾', [escaped], options)).toBe('$1{{char}}：「起雾」');
    expect(applyRegexPipeline('小宁：起雾', [escaped], options)).toBe('小宁：起雾');
    const raw = rule({ findRegex: '/{{char}}/g', substituteRegex: 1 });
    expect(applyRegexPipeline('雾灯', [raw], { ...display, expandMacros: () => '雾|灯' })).toBe(
      '雪雪',
    );
    expect(applyRegexPipeline('雾灯', [raw], { ...display, expandMacros: () => '' })).toBe('雾灯');
  });

  it('never expands a replacement macro for a miss, disabled rule or an empty input', () => {
    const expandMacros = vi.fn(() => '改写');
    const script = rule({ replaceString: '{{setvar::x::y}}' });
    const options = { ...display, expandMacros };
    expect(applyRegexPipeline('晴', [script], options)).toBe('晴');
    expect(applyRegexPipeline('雾', [{ ...script, disabled: true }], options)).toBe('雾');
    expect(
      applyRegexPipeline('', [rule({ findRegex: '/^/', replaceString: '{{user}}' })], options),
    ).toBe('');
    expect(expandMacros).not.toHaveBeenCalled();
  });

  it('does not execute unused trim macros or find macros after a preceding deletion', () => {
    const expandMacros = vi.fn(() => '不应执行');
    const scripts = [
      rule({ replaceString: '', trimStrings: ['{{setvar::unused::1}}'] }),
      rule({ findRegex: '{{setvar::empty::1}}', substituteRegex: 1 }),
    ];
    const result = traceRegexPipeline('雾', scripts, { ...display, expandMacros });
    expect(result.finalOutput).toBe('');
    expect(result.steps[1].status).toBe('skipped');
    expect(expandMacros).not.toHaveBeenCalled();
  });

  it('retains the last good step when the runtime cannot finish a replacement', () => {
    const expandMacros = () => {
      throw new RangeError('private runtime details');
    };
    const options = { ...display, expandMacros };
    const scripts = [
      rule(),
      rule({ findRegex: '雪', replaceString: '{{char}}' }),
      rule({ findRegex: '雪', replaceString: '落雪' }),
    ];
    const result = traceRegexPipeline('雾', scripts, options);
    expect(result.steps[1]).toMatchObject({
      status: 'invalid-regex',
      before: '雪',
      after: '雪',
      changes: [],
    });
    expect(result.steps[1].reason).not.toContain('private');
    expect(result.finalOutput).toBe('落雪');
    expect(applyRegexPipeline('雾', scripts, options)).toBe('落雪');
  });

  it('keeps late matches and extension data in long rule sets without clipping', () => {
    const scripts = Array.from({ length: 641 }, (_, index) =>
      rule({ id: String(index), findRegex: '/（' + index + '）/g', replaceString: '结束' }),
    );
    const prefix = '夜雨'.repeat(12000);
    const trace = traceRegexPipeline(prefix + '（640）', scripts, display);
    expect(trace.steps).toHaveLength(scripts.length);
    expect(trace.finalOutput).toBe(prefix + '结束');
    expect(trace.steps[640].changes[0].beforeStart).toBe(prefix.length);
  });
});

describe('工坊 · 剧场消费与存档隔离', () => {
  function stage() {
    const chat = parseChatJsonl(
      [
        { user_name: '旅客', character_name: '阿宁' },
        { name: '旁白', is_system: true, mes: '雾里有人。' },
        { name: '旅客', is_user: true, mes: '雾里是谁？' },
        {
          name: '阿宁',
          mes: '雾里有灯。',
          swipes: ['雾里有灯。', '候选'],
          extra: { reasoning: '雾里思路' },
        },
      ]
        .map((row) => JSON.stringify(row))
        .join('\n'),
    );
    const s: TheaterSession = {
      id: 'story',
      title: '旧渡',
      userName: chat.userName,
      characterName: chat.characterName,
      persona: '',
      presetId: DEFAULT_UNBOUND_PRESET.id,
      characterCardId: null,
      canon: null,
      messages: chat.messages,
      enabledWorldBookIds: [],
      createdAt: 0,
      updatedAt: 0,
      localVars: { hue: '青' },
    };
    const globalVars = { weather: '晴' };
    const [system, user, assistant] = chat.messages;
    return { chat, s, globalVars, system, user, assistant };
  }

  it('separates user, AI, lore and reasoning display from the outgoing prompt and stored swipe', () => {
    const { chat, s, globalVars, system, user, assistant } = stage();
    const regexScripts = [
      rule({ placement: [target.USER_INPUT], markdownOnly: true, replaceString: '烟' }),
      rule({ placement: [target.USER_INPUT], promptOnly: true, replaceString: '云' }),
      rule({
        markdownOnly: true,
        replaceString: '{{user}}的{{getvar::hue}}灯{{setglobalvar::weather::雨}}',
      }),
      rule({ promptOnly: true, maxDepth: 0, replaceString: '船' }),
      rule({ placement: [target.WORLD_INFO], promptOnly: true, replaceString: '星' }),
      rule({ placement: [target.REASONING], replaceString: '折叠' }),
    ];
    const props = { turn: assistant, s, depth: 0, regexScripts, globalVars };
    expect(displayTurn({ ...props, turn: system, depth: 2 })).toBe('雾里有人。');
    expect(displayTurn({ ...props, turn: user, depth: 1 })).toBe('烟里是谁？');
    expect(displayTurn(props)).toBe('旅客的青灯里有灯。');
    expect(displayReasoning(props)).toBe('折叠里思路');
    expect(globalVars.weather).toBe('晴');
    const assembled = assembleTheaterPrompt({
      ...s,
      preset: DEFAULT_UNBOUND_PRESET,
      history: s.messages,
      worldBooks: [parseWorldBookObject({ entries: [{ constant: true, content: '雾里有桥。' }] })],
      regexScripts,
      globalVars,
      pureTavernMode: true,
    });
    const request = assembled.messages.map((message) => message.content).join('\n');
    expect(request).toContain('云里是谁？');
    expect(request).toContain('船里有灯。');
    expect(request).toContain('星里有桥。');
    expect(request).not.toMatch(/折叠|思路|候选|烟里|旅客的青灯/);
    const saved = parseChatJsonl(serializeChatJsonl({ ...chat }));
    expect(saved.messages.map((m) => m.content)).toEqual([
      '雾里有人。',
      '雾里是谁？',
      '雾里有灯。',
    ]);
    expect(saved.messages[2]).toMatchObject({
      reasoning: '雾里思路',
      swipes: ['雾里有灯。', '候选'],
    });
  });

  it('mounts a regex-produced document only in the finished turn’s isolated iframe', () => {
    const { s, assistant, globalVars } = stage();
    const regexScripts = [
      rule({
        markdownOnly: true,
        replaceString: '<html><body><div>{{match}}</div><script>1</script></body></html>',
      }),
    ];
    const render = (streaming: boolean) =>
      renderToStaticMarkup(
        createElement(ThemeProvider, {
          storage: null,
          children: createElement(StageText, {
            turn: assistant,
            s,
            depth: 0,
            regexScripts,
            globalVars,
            streaming,
            suggest: vi.fn(),
            setVar: vi.fn(),
          }),
        }),
      );
    const pending = render(true);
    expect(pending).not.toContain('<iframe');
    expect(pending).toContain('正在载入前端视图');
    const complete = render(false);
    expect(complete).toContain('<iframe');
    expect(complete).toContain('sandbox="allow-scripts allow-same-origin"');
    expect(complete).not.toMatch(/<script>|雾里思路|候选/);
    expect(complete).toContain('里有灯。');
    expect(assistant.content).toBe('雾里有灯。');
  });
});
