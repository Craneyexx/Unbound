/**
 * SillyTavern STscript piped slash-command parser & pure executor.
 * Supports `|` piping, `{{pipe}}` substitution, quoted arguments, named `key=value`
 * args, and core commands:
 *   /setvar, /getvar, /addvar, /delvar, /flushvar,
 *   /setglobalvar, /getglobalvar, /addglobalvar,
 *   /send, /sendas, /sys, /echo, /trigger, /pass
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 */

import { expandTavernMacros, type MacroContext } from './macros.js';
import {
  applyVariableAddition,
  deleteOwnVar,
  readVariablePath,
  writeVariablePath,
} from './variablePath.js';

export interface STScriptCommand {
  raw: string;
  name: string;
  namedArgs: Record<string, string>;
  positional: string;
}

export interface STScriptEffect {
  kind: 'send' | 'sendas' | 'sys' | 'echo' | 'trigger';
  text: string;
  speaker?: string;
}

export interface STScriptExecutionResult {
  pipe: string;
  executed: string[];
  effects: STScriptEffect[];
  localVars: Record<string, string>;
  globalVars: Record<string, string>;
}

/**
 * Splits a slash script on unquoted, unescaped `|` separators (ignoring pipes inside `{{...}}`).
 */
export function splitSTScriptPipeline(script: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;
  let braceDepth = 0;

  for (let i = 0; i < script.length; i += 1) {
    const ch = script[i];
    const next = script[i + 1];

    if (ch === '\\' && next !== undefined) {
      buf += ch + next;
      i += 1;
      continue;
    }
    if (quote) {
      buf += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '{' && next === '{') {
      braceDepth += 1;
      buf += '{{';
      i += 1;
      continue;
    }
    if (ch === '}' && next === '}' && braceDepth > 0) {
      braceDepth -= 1;
      buf += '}}';
      i += 1;
      continue;
    }
    if (braceDepth === 0 && (ch === '"' || ch === "'")) {
      quote = ch;
      buf += ch;
      continue;
    }
    if (braceDepth === 0 && ch === '|') {
      const segment = buf.trim();
      if (segment) parts.push(segment);
      buf = '';
      continue;
    }
    buf += ch;
  }
  const tail = buf.trim();
  if (tail) parts.push(tail);
  return parts;
}

function unquote(value: string): string {
  const t = value.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1).replace(/\\(["'\\])/g, '$1');
  }
  return t;
}

export function parseSTScriptCommand(segment: string): STScriptCommand | null {
  const trimmed = segment.trim();
  if (!trimmed.startsWith('/')) return null;

  const firstSpace = trimmed.search(/\s/);
  const name = (firstSpace < 0 ? trimmed.slice(1) : trimmed.slice(1, firstSpace)).toLowerCase();
  if (!name) return null;
  let rest = firstSpace < 0 ? '' : trimmed.slice(firstSpace).trimStart();

  const namedArgs: Record<string, string> = {};
  const namedPattern = /^([a-zA-Z_][\w-]*)=("([^"\\]|\\.)*"|'([^'\\]|\\.)*'|\S+)\s*/;
  let match: RegExpExecArray | null;
  while ((match = namedPattern.exec(rest)) !== null) {
    namedArgs[match[1].toLowerCase()] = unquote(match[2]);
    rest = rest.slice(match[0].length);
  }

  return {
    raw: trimmed,
    name,
    namedArgs,
    positional: unquote(rest),
  };
}

export function isSTScriptInput(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return false;
  return /^\/[a-zA-Z_][\w-]*(?:\s|$|\|)/.test(trimmed);
}

export function executeSTScript(
  script: string,
  ctx: {
    localVars: Record<string, string>;
    globalVars: Record<string, string>;
    charName?: string;
    userName?: string;
    persona?: string;
    scenario?: string;
    lastMessage?: string;
    lastUserMessage?: string;
    lastCharMessage?: string;
  },
): STScriptExecutionResult {
  const localVars: Record<string, string> = { ...ctx.localVars };
  const globalVars: Record<string, string> = { ...ctx.globalVars };
  const executed: string[] = [];
  const effects: STScriptEffect[] = [];
  let pipe = '';

  const expand = (input: string): string => {
    const withPipe = input.replace(/\{\{pipe\}\}/gi, () => pipe);
    const macroCtx: MacroContext = {
      charName: ctx.charName ?? '',
      userName: ctx.userName ?? '',
      persona: ctx.persona,
      scenario: ctx.scenario,
      lastMessage: ctx.lastMessage,
      lastUserMessage: ctx.lastUserMessage,
      lastCharMessage: ctx.lastCharMessage,
      localVars,
      globalVars,
    };
    return expandTavernMacros(withPipe, macroCtx);
  };

  for (const segment of splitSTScriptPipeline(script)) {
    const cmd = parseSTScriptCommand(segment);
    if (!cmd) continue;
    executed.push(cmd.name);

    const resolveArg = (k: string): string | undefined =>
      Object.prototype.hasOwnProperty.call(cmd.namedArgs, k)
        ? expand(cmd.namedArgs[k])
        : undefined;
    const pos = expand(cmd.positional);

    switch (cmd.name) {
      case 'pass': {
        pipe = pos || pipe;
        break;
      }
      case 'setvar': {
        const key = resolveArg('key');
        if (key) {
          const val = pos || pipe;
          writeVariablePath(key, val, localVars);
          pipe = val;
        }
        break;
      }
      case 'setglobalvar': {
        const key = resolveArg('key');
        if (key) {
          const val = pos || pipe;
          writeVariablePath(key, val, globalVars);
          pipe = val;
        }
        break;
      }
      case 'getvar': {
        const key = resolveArg('key') ?? pos;
        pipe = key ? (readVariablePath(key, localVars) ?? '') : '';
        break;
      }
      case 'getglobalvar': {
        const key = resolveArg('key') ?? pos;
        pipe = key ? (readVariablePath(key, globalVars) ?? '') : '';
        break;
      }
      case 'addvar': {
        const key = resolveArg('key');
        if (key) {
          const delta = pos || pipe;
          const updated = applyVariableAddition(readVariablePath(key, localVars), delta, false);
          writeVariablePath(key, updated, localVars);
          pipe = readVariablePath(key, localVars) ?? '';
        }
        break;
      }
      case 'addglobalvar': {
        const key = resolveArg('key');
        if (key) {
          const delta = pos || pipe;
          const updated = applyVariableAddition(readVariablePath(key, globalVars), delta, false);
          writeVariablePath(key, updated, globalVars);
          pipe = readVariablePath(key, globalVars) ?? '';
        }
        break;
      }
      case 'delvar':
      case 'flushvar': {
        const key = resolveArg('key') ?? pos;
        if (key) {
          deleteOwnVar(localVars, key);
          writeVariablePath(key, null, localVars);
        }
        break;
      }
      case 'send': {
        const text = pos || pipe;
        if (text) {
          effects.push({ kind: 'send', text });
          pipe = text;
        }
        break;
      }
      case 'sendas': {
        const text = pos || pipe;
        const speaker = resolveArg('name') ?? ctx.charName ?? '叙事者';
        if (text) {
          effects.push({ kind: 'sendas', text, speaker });
          pipe = text;
        }
        break;
      }
      case 'sys':
      case 'narrator': {
        const text = pos || pipe;
        if (text) {
          effects.push({ kind: 'sys', text });
          pipe = text;
        }
        break;
      }
      case 'echo': {
        const text = pos || pipe;
        if (text) {
          effects.push({ kind: 'echo', text });
          pipe = text;
        }
        break;
      }
      case 'trigger': {
        const text = pos || pipe;
        effects.push({ kind: 'trigger', text });
        break;
      }
      default:
        // Leave unknown slash commands gracefully as pass-through without throwing.
        break;
    }
  }

  return { pipe, executed, effects, localVars, globalVars };
}
