/**
 * SillyTavern-compatible balanced macro expansion engine (Stage 7E upgrade).
 * Supports:
 * - Balanced `{{...}}` parsing (handles nested braces in JSON assignments & nested macros)
 * - `<user>` / `<char>` / `<bot>` legacy aliases
 * - Single-line `{{// ...}}` and block `{{//}}...{{///}}` comments
 * - Whitespace control `{{trim}}`, scoped `{{trim}}...{{/trim}}`, `{{newline}}`, `{{space}}`
 * - Selection `{{random::a::b::c}}` & deterministic `{{pick::a::b::c}}`
 * - Dice `{{roll:...}}` with 50ms long-task guard
 * - Nested dotted-path variables (`getvar`, `xbgetvar`, `var`, `setvar`, `addvar`, `incvar`, `decvar`, `deletevar`, `hasvar`, and `*globalvar` variants)
 * - Shorthand `{{.key}}`, `{{.key = val}}`, `{{.key ?? val}}`, `{{.key || val}}`, `{{.key++}}`, `{{.key--}}`, `{{.key += val}}`, `{{$global}}`
 * - Conditionals `{{if cond::then}}` & `{{if cond}}...{{else}}...{{/if}}`
 * - `SPreset.MacroNest` iterative nested expansion (bounded cycle guard)
 * - Context macros (`lastGenerationType`, `lastMessageId`, `lastChatMessage`, `maxContext`, `maxResponse`, `maxPrompt`, `charFirstMessage`, `outlet`, etc.)
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 */

import {
  applyVariableAddition,
  readVariablePath,
  writeVariablePath,
} from './variablePath.js';

export interface MacroContext {
  charName: string;
  userName: string;
  persona?: string;
  scenario?: string;
  lastMessage?: string;
  lastUserMessage?: string;
  lastCharMessage?: string;
  lastMessageId?: number;
  generationType?: string;
  model?: string;
  input?: string;
  description?: string;
  personality?: string;
  mesExamples?: string;
  original?: string;
  maxContext?: number;
  maxResponse?: number;
  summary?: string;
  firstMessage?: string;
  alternateGreetings?: string[];
  outlets?: Record<string, string>;
  pickSeed?: string;
  isMobile?: boolean;
  /** When true (SPreset.MacroNest), iteratively re-expands output until fixed point. */
  macroNest?: boolean;
  localVars: Record<string, string>;
  globalVars: Record<string, string>;
  rng?: () => number;
}

interface ParsedTag {
  start: number;
  end: number;
  rawInner: string;
  body: string;
  head: string;
  args: string[];
  preserve: boolean;
  closeIdx?: number;
}

const PARAMETERIZED = new Set([
  'var',
  'getvar',
  'getglobalvar',
  'xbgetvar',
  'setvar',
  'setglobalvar',
  'addvar',
  'addglobalvar',
  'incvar',
  'incglobalvar',
  'decvar',
  'decglobalvar',
  'deletevar',
  'deleteglobalvar',
  'hasvar',
  'hasglobalvar',
  'random',
  'pick',
  'roll',
  'outlet',
  'datetimeformat',
  'charfirstmessage',
  'newline',
  'space',
  'trim',
  'reverse',
]);

const ASSIGNMENT_MACROS = new Set(['setvar', 'setglobalvar', 'addvar', 'addglobalvar']);

const CONDITION_MACROS = new Set([
  'user',
  'char',
  'persona',
  'scenario',
  'description',
  'personality',
  'chardescription',
  'charpersonality',
  'charscenario',
  'ismobile',
  'input',
  'summary',
  'model',
  'lastusermessage',
  'lastcharmessage',
  'lastmessage',
  'lastchatmessage',
  'lastmessageid',
  'lastgenerationtype',
  'maxcontext',
  'maxresponse',
  'maxprompt',
  'noop',
]);

function aliasAngleTags(template: string): string {
  if (!template.includes('<')) return template;
  return template.replace(/<(user|char|bot)>/gi, (_full, name: string) => {
    const lower = name.toLowerCase();
    return lower === 'bot' ? '{{char}}' : `{{${lower}}}`;
  });
}

function splitTopLevelArgs(text: string, keepRemainder: boolean): string[] {
  const args: string[] = [];
  let level = 0;
  let start = 0;
  let i = 0;
  while (i < text.length) {
    if (text[i] === '{' && text[i + 1] === '{') {
      level += 1;
      i += 2;
      continue;
    }
    if (text[i] === '}' && text[i + 1] === '}' && level > 0) {
      level -= 1;
      i += 2;
      continue;
    }
    if (level === 0 && text[i] === ':' && text[i + 1] === ':') {
      args.push(text.slice(start, i).trim());
      i += 2;
      start = i;
      if (keepRemainder) {
        args.push(text.slice(start));
        return args;
      }
      continue;
    }
    i += 1;
  }
  args.push(text.slice(start).trim());
  return args;
}

function parseTagMeta(start: number, end: number, rawInner: string): ParsedTag {
  const trimmed = rawInner.trim();
  const preserve = trimmed.startsWith('#');
  const body = preserve ? trimmed.slice(1).trim() : trimmed;

  if (body.startsWith('//')) {
    return {
      start,
      end,
      rawInner,
      body,
      head: body === '///' ? '///' : '//',
      args: [],
      preserve,
    };
  }
  if (body.startsWith('/')) {
    return {
      start,
      end,
      rawInner,
      body,
      head: '/' + body.slice(1).trim().toLowerCase(),
      args: [],
      preserve,
    };
  }

  const headMatch = /^([^\s:]+)/.exec(body);
  const name = headMatch ? headMatch[1] : '';
  const head = name.toLowerCase();
  const rest = body.slice(name.length).replace(/^[ \t]+/, '');
  const isAssign = ASSIGNMENT_MACROS.has(head);

  let args: string[] = [];
  if (rest.startsWith('::')) {
    args = splitTopLevelArgs(rest.slice(2), isAssign);
  } else if (rest.startsWith(':')) {
    args = [rest.slice(1)];
  } else if (rest) {
    if (isAssign || head === 'if' || head === 'random' || head === 'pick') {
      args = splitTopLevelArgs(rest, isAssign);
    } else {
      args = [rest];
    }
  }

  return { start, end, rawInner, body, head, args, preserve };
}

function scanTags(template: string): ParsedTag[] {
  if (!template.includes('{{')) return [];
  const tags: ParsedTag[] = [];
  const stack: Array<{ start: number; objDepth: number; quoted: boolean }> = [];
  let i = 0;

  while (i < template.length) {
    const ch = template[i];
    if (ch === '\\' && stack.length > 0 && i + 1 < template.length) {
      i += 2;
      continue;
    }
    if (ch === '{' && template[i + 1] === '{') {
      stack.push({ start: i, objDepth: 0, quoted: false });
      i += 2;
      continue;
    }
    if (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (ch === '"' && top.objDepth > 0) {
        top.quoted = !top.quoted;
        i += 1;
        continue;
      }
      if (!top.quoted) {
        if (ch === '{') {
          top.objDepth += 1;
          i += 1;
          continue;
        }
        if (ch === '}') {
          if (top.objDepth > 0) {
            top.objDepth -= 1;
            i += 1;
            continue;
          }
          if (template[i + 1] === '}') {
            const start = stack.pop()!.start;
            const end = i + 2;
            if (stack.length === 0) {
              tags.push(parseTagMeta(start, end, template.slice(start + 2, i)));
            }
            i = end;
            continue;
          }
        }
      }
    }
    i += 1;
  }

  // Pair scoped tags ({{if}}...{{/if}}, {{//}}...{{///}}, {{trim}}...{{/trim}}, etc.)
  const pending = new Map<string, number[]>();
  for (let idx = 0; idx < tags.length; idx += 1) {
    const tag = tags[idx];
    if (tag.head === '///' || (tag.head.startsWith('/') && tag.head !== '//')) {
      const key = tag.head === '///' ? '//' : tag.head.slice(1);
      const list = pending.get(key);
      if (list && list.length > 0) {
        const opener = list.pop()!;
        tags[opener].closeIdx = idx;
      }
      continue;
    }
    if (
      (tag.head === 'if' && tag.args.length === 1) ||
      tag.body === '//' ||
      (ASSIGNMENT_MACROS.has(tag.head) && tag.args.length === 1) ||
      tag.head === 'trim' && tag.args.length === 0
    ) {
      // Only pair `{{trim}}` if a matching `{{/trim}}` actually exists later;
      // otherwise `{{trim}}` behaves as inline whitespace trimmer.
      if (tag.head === 'trim') {
        const hasClose = tags.slice(idx + 1).some((t) => t.head === '/trim');
        if (!hasClose) continue;
      }
      const list = pending.get(tag.head) ?? [];
      list.push(idx);
      pending.set(tag.head, list);
    }
  }
  return tags;
}

function truthy(value: string | undefined): boolean {
  const norm = (value ?? '').trim().toLowerCase();
  return norm !== '' && norm !== '0' && norm !== 'false' && norm !== 'off' && norm !== 'no';
}

function splitIfBranch(content: string, when: boolean): string {
  if (!content.includes('{{')) return when ? content : '';
  const tags = scanTags(content);
  let i = 0;
  while (i < tags.length) {
    const t = tags[i];
    if (t.head === 'else') {
      return when ? content.slice(0, t.start) : content.slice(t.end);
    }
    i = (t.closeIdx ?? i) + 1;
  }
  return when ? content : '';
}

function parseShorthand(body: string): {
  key: string;
  global: boolean;
  op: string;
  value: string;
} | null {
  if (!body.startsWith('.') && !body.startsWith('$')) return null;
  const match =
    /^([.$])([\p{L}_][\p{L}\p{N}_-]*(?:\.[\p{L}\p{N}_-]+)*)\s*(\|\|=|\?\?=|\|\||\?\?|\+\+|--|\+=|-=|==|!=|>=|<=|>|<|=)?\s*([\s\S]*)$/u.exec(
      body,
    );
  if (!match) return null;
  return {
    global: match[1] === '$',
    key: match[2],
    op: match[3] ?? '',
    value: match[4] ?? '',
  };
}

function hashPickIndex(seed: string, count: number): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h % count;
}

function splitChoices(args: string[]): string[] {
  if (args.length !== 1) return args;
  const raw = args[0];
  if (raw.includes('::')) {
    return raw.split('::').map((s) => s.trim());
  }
  const choices: string[] = [];
  let seg = '';
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === ',' && seg.endsWith('\\')) {
      seg = seg.slice(0, -1) + ',';
    } else if (raw[i] === ',') {
      choices.push(seg.trim());
      seg = '';
    } else {
      seg += raw[i];
    }
  }
  choices.push(seg.trim());
  return choices;
}

function formatDateWithPattern(date: Date, fmt: string): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const map: Record<string, string> = {
    YYYY: String(date.getFullYear()),
    yyyy: String(date.getFullYear()),
    MM: pad(date.getMonth() + 1),
    DD: pad(date.getDate()),
    dd: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds()),
  };
  return fmt.replace(/YYYY|yyyy|MM|DD|dd|HH|mm|ss/g, (tok) => map[tok] ?? tok);
}

function rollDice(
  expr: string,
  rng: () => number,
  original: string,
  clock: { started?: number; exhausted?: boolean },
): string {
  const match = /^\s*(\d*)\s*d\s*(\d+)\s*([+-]\s*\d+)?\s*$/i.exec(expr);
  if (!match || clock.exhausted) return original;
  const count = Number(match[1] || '1');
  const sides = Number(match[2]);
  const mod = match[3] ? Number(match[3].replace(/\s+/g, '')) : 0;
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    !Number.isSafeInteger(sides) ||
    sides < 1 ||
    !Number.isSafeInteger(mod) ||
    !Number.isSafeInteger(count * sides + mod)
  ) {
    return original;
  }
  if (sides === 1) return String(mod + count);

  clock.started ??= Date.now();
  let total = mod;
  for (let i = 0; i < count; i += 1) {
    if (i && i % 4096 === 0 && Date.now() - clock.started >= 50) {
      clock.exhausted = true;
      return original;
    }
    total += Math.floor(rng() * sides) + 1;
  }
  return String(total);
}

function expandOnce(
  template: string,
  ctx: MacroContext,
  clock: { started?: number; exhausted?: boolean },
  pickPath = '',
  depth = 0,
): string {
  if (!template || depth > 24) return template;
  const source = aliasAngleTags(template);
  if (!source.includes('{{')) return source;

  const rng = ctx.rng ?? Math.random;
  const now = new Date();
  const tags = scanTags(source);
  if (tags.length === 0) return source;

  let cursor = 0;
  let result = '';
  let trimNextLeading = false;

  const append = (chunk: string) => {
    let text = chunk;
    if (trimNextLeading) {
      text = text.replace(/^[ \t\r\n]+/, '');
      trimNextLeading = false;
    }
    result += text;
  };

  const expandArg = (raw: string, tagOffset: number, argIdx: number): string => {
    if (!raw.includes('{{')) return raw;
    return expandOnce(raw, ctx, clock, `${pickPath}/${tagOffset}.${argIdx}`, depth + 1);
  };

  const readVar = (key: string, global: boolean): string | undefined =>
    readVariablePath(key, global ? ctx.globalVars : ctx.localVars);

  const writeVar = (key: string, val: unknown, global: boolean) => {
    writeVariablePath(key, val, global ? ctx.globalVars : ctx.localVars);
  };

  let idx = 0;
  while (idx < tags.length) {
    const tag = tags[idx];
    if (tag.start > cursor) {
      append(source.slice(cursor, tag.start));
    }
    const rawToken = source.slice(tag.start, tag.end);
    cursor = tag.end;
    idx += 1;

    let scope: string | undefined;
    if (tag.closeIdx !== undefined) {
      const closeTag = tags[tag.closeIdx];
      scope = source.slice(tag.end, closeTag.start);
      cursor = closeTag.end;
      idx = tag.closeIdx + 1;
    }

    // Comments: {{// ...}} or {{//}}...{{///}}
    if (tag.head === '//') {
      continue;
    }

    // Conditionals: {{if cond::then}} or {{if cond}}...{{else}}...{{/if}}
    if (tag.head === 'if' && tag.args.length >= 1) {
      const branch = scope ?? (tag.args.length >= 2 ? tag.args[1] : undefined);
      if (branch !== undefined) {
        let cond = tag.args[0].trim();
        const invert = cond.startsWith('!');
        if (invert) cond = cond.slice(1).trim();
        if (
          cond.startsWith('.') ||
          cond.startsWith('$') ||
          CONDITION_MACROS.has(cond.toLowerCase())
        ) {
          cond = `{{${cond}}}`;
        }
        const evaluated = expandArg(cond, tag.start, 0);
        const selected = splitIfBranch(branch, truthy(evaluated) !== invert);
        const out = expandArg(selected, tag.start, 1);
        append(tag.preserve ? out : out.trim());
        continue;
      }
    }

    // Shorthand variable operations: {{.hp}}, {{.hp = 10}}, {{.hp++}}, {{$flag}}
    const short = parseShorthand(tag.body);
    if (short) {
      const old = readVar(short.key, short.global);
      const before = old ?? '';
      if (!short.op) {
        append(before);
        continue;
      }
      if ((short.op.startsWith('??') && old !== undefined) || (short.op.startsWith('||') && truthy(old))) {
        append(before);
        continue;
      }
      if (short.op === '++' || short.op === '--') {
        const nextVal = applyVariableAddition(old, short.op === '++' ? 1 : -1, true);
        writeVar(short.key, nextVal, short.global);
        append(readVar(short.key, short.global) ?? '');
        continue;
      }
      const rhs = expandArg(short.value, tag.start, 1);
      switch (short.op) {
        case '=':
          writeVar(short.key, rhs, short.global);
          break;
        case '??=':
        case '||=':
          writeVar(short.key, rhs, short.global);
          append(rhs);
          break;
        case '??':
        case '||':
          append(rhs);
          break;
        case '==':
          append(String(before === rhs));
          break;
        case '!=':
          append(String(before !== rhs));
          break;
        case '>':
        case '>=':
        case '<':
        case '<=': {
          const a = Number(before);
          const b = Number(rhs);
          if (!Number.isFinite(a) || !Number.isFinite(b)) {
            append('false');
          } else {
            append(
              String(
                short.op === '>' ? a > b : short.op === '>=' ? a >= b : short.op === '<' ? a < b : a <= b,
              ),
            );
          }
          break;
        }
        case '+=':
          writeVar(short.key, applyVariableAddition(old, rhs, false), short.global);
          break;
        case '-=': {
          const amt = Number(rhs);
          if (Number.isFinite(amt)) {
            writeVar(short.key, applyVariableAddition(old, -amt, true), short.global);
          }
          break;
        }
        default:
          break;
      }
      continue;
    }

    const head = tag.head;
    if ((tag.args.length > 0 || scope !== undefined) && !PARAMETERIZED.has(head)) {
      if (head !== 'banned' && head !== 'noop') {
        append(source.slice(tag.start, cursor));
      }
      continue;
    }

    const args = tag.args.map((a, i) => expandArg(a, tag.start, i + 1));
    const expandedScope =
      scope !== undefined
        ? expandArg(tag.preserve ? scope : scope.trim(), tag.start, args.length + 1)
        : undefined;
    const isGlobal = head.endsWith('globalvar');

    switch (head) {
      case 'char':
        append(ctx.charName);
        break;
      case 'user':
        append(ctx.userName);
        break;
      case 'persona':
        append(ctx.persona ?? '');
        break;
      case 'scenario':
      case 'charscenario':
        append(ctx.scenario ?? '');
        break;
      case 'description':
      case 'chardescription':
        append(ctx.description ?? '');
        break;
      case 'personality':
      case 'charpersonality':
        append(ctx.personality ?? '');
        break;
      case 'mesexamples':
      case 'mesexamplesraw':
        append(ctx.mesExamples ?? '');
        break;
      case 'original':
        append(ctx.original ?? '');
        break;
      case 'model':
        append(ctx.model ?? '');
        break;
      case 'input':
        append(ctx.input ?? '');
        break;
      case 'summary':
        append(ctx.summary ?? '');
        break;
      case 'ismobile':
        append(ctx.isMobile === false ? 'false' : 'true');
        break;
      case 'lastmessage':
        append(ctx.lastMessage ?? '');
        break;
      case 'lastusermessage':
        append(ctx.lastUserMessage ?? '');
        break;
      case 'lastcharmessage':
        append(ctx.lastCharMessage ?? '');
        break;
      case 'lastchatmessage':
        append((ctx.lastCharMessage || ctx.lastMessage || '').trim());
        break;
      case 'lastmessageid':
        append(String(ctx.lastMessageId ?? 0));
        break;
      case 'lastgenerationtype':
        append(ctx.generationType ?? 'normal');
        break;
      case 'maxcontext':
      case 'maxcontexttokens':
        append(ctx.maxContext !== undefined ? String(ctx.maxContext) : '');
        break;
      case 'maxresponse':
      case 'maxresponsetokens':
        append(ctx.maxResponse !== undefined ? String(ctx.maxResponse) : '');
        break;
      case 'maxprompt':
        append(
          ctx.maxContext !== undefined
            ? String(Math.max(0, ctx.maxContext - Math.max(0, ctx.maxResponse ?? 0)))
            : '',
        );
        break;
      case 'charfirstmessage': {
        const list = [ctx.firstMessage ?? '', ...(ctx.alternateGreetings ?? [])];
        const i = args.length > 0 ? Number(args[0]) : 0;
        append(Number.isInteger(i) && i >= 0 && i < list.length ? list[i] : '');
        break;
      }
      case 'outlet':
        append(args[0] ? (ctx.outlets?.[args[0]] ?? '') : '');
        break;
      case 'newline': {
        const count = args.length === 0 ? 1 : Number(args[0]);
        append(Number.isInteger(count) && count >= 0 ? '\n'.repeat(Math.min(count, 256)) : rawToken);
        break;
      }
      case 'space': {
        const count = args.length === 0 ? 1 : Number(args[0]);
        append(Number.isInteger(count) && count >= 0 ? ' '.repeat(Math.min(count, 256)) : rawToken);
        break;
      }
      case 'trim':
        if (expandedScope !== undefined) {
          append(expandedScope.trim());
        } else {
          result = result.replace(/[ \t\r\n]+$/, '');
          trimNextLeading = true;
        }
        break;
      case 'reverse':
        append(args.length > 0 ? Array.from(args[0]).reverse().join('') : rawToken);
        break;
      case 'noop':
      case 'banned':
        break;
      case 'date':
        append(now.toLocaleDateString('zh-CN'));
        break;
      case 'time':
        append(now.toLocaleTimeString('zh-CN', { hour12: false }));
        break;
      case 'isodate':
        append(formatDateWithPattern(now, 'YYYY-MM-DD'));
        break;
      case 'isotime':
        append(formatDateWithPattern(now, 'HH:mm'));
        break;
      case 'weekday':
        append(now.toLocaleDateString('zh-CN', { weekday: 'long' }));
        break;
      case 'datetimeformat':
        append(args[0] ? formatDateWithPattern(now, args[0]) : rawToken);
        break;
      case 'var':
        if (args.length === 1 && args[0]) {
          const val = readVar(args[0], false);
          append(val !== undefined ? val : rawToken);
        } else {
          append(rawToken);
        }
        break;
      case 'getvar':
      case 'getglobalvar':
      case 'xbgetvar':
        if (args.length === 1 && args[0]) {
          append(readVar(args[0], isGlobal) ?? '');
        } else {
          append(rawToken);
        }
        break;
      case 'setvar':
      case 'setglobalvar': {
        const key = (args[0] ?? '').trim();
        const val =
          expandedScope !== undefined
            ? expandedScope
            : args.length >= 2
              ? args.slice(1).join('::')
              : undefined;
        if (key && val !== undefined) {
          writeVar(key, val, isGlobal);
        } else {
          append(rawToken);
        }
        break;
      }
      case 'addvar':
      case 'addglobalvar': {
        const key = (args[0] ?? '').trim();
        const delta =
          expandedScope !== undefined
            ? expandedScope
            : args.length >= 2
              ? args.slice(1).join('::')
              : undefined;
        if (key && delta !== undefined) {
          const updated = applyVariableAddition(readVar(key, isGlobal), delta, false);
          writeVar(key, updated, isGlobal);
        } else {
          append(rawToken);
        }
        break;
      }
      case 'incvar':
      case 'incglobalvar':
      case 'decvar':
      case 'decglobalvar': {
        const key = (args[0] ?? '').trim();
        if (key) {
          const step = head.startsWith('inc') ? 1 : -1;
          const updated = applyVariableAddition(readVar(key, isGlobal), step, true);
          writeVar(key, updated, isGlobal);
          append(readVar(key, isGlobal) ?? '');
        } else {
          append(rawToken);
        }
        break;
      }
      case 'deletevar':
      case 'deleteglobalvar': {
        const key = (args[0] ?? '').trim();
        if (key) writeVar(key, null, isGlobal);
        break;
      }
      case 'hasvar':
      case 'hasglobalvar': {
        const key = (args[0] ?? '').trim();
        append(String(Boolean(key && readVar(key, isGlobal) !== undefined)));
        break;
      }
      case 'random':
      case 'pick': {
        const choices = splitChoices(args);
        if (choices.length === 0) break;
        if (head === 'random') {
          append(choices[Math.floor(rng() * choices.length)] ?? '');
        } else {
          const seed = `${ctx.pickSeed ?? ''}/${pickPath}/${tag.start}/${choices.join('|')}`;
          append(choices[hashPickIndex(seed, choices.length)] ?? '');
        }
        break;
      }
      case 'roll': {
        const expr = (args[0] ?? '').replace(/^:+/, '').trim();
        append(rollDice(expr, rng, rawToken, clock));
        break;
      }
      default: {
        // Leave unknown macros intact so third-party syntax is never destroyed.
        append(rawToken);
        break;
      }
    }
  }

  if (cursor < source.length) {
    append(source.slice(cursor));
  }
  return result;
}

export function expandTavernMacros(text: string, ctx: MacroContext): string {
  if (!text) return text;
  if (!text.includes('{{') && !text.includes('<')) return text;

  const clock: { started?: number; exhausted?: boolean } = {};
  let current = expandOnce(text, ctx, clock);

  // SPreset.MacroNest: iteratively expand until fixed point (with cycle guard)
  if (ctx.macroNest) {
    for (let pass = 0; pass < 12; pass += 1) {
      if (!current.includes('{{')) break;
      const next = expandOnce(current, ctx, clock, `nest_${pass}`);
      if (next === current) break;
      current = next;
    }
  }
  return current;
}
