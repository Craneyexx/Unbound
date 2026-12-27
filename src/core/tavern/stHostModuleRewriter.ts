/**
 * SillyTavern browser extension ES module rewriter & relative import discoverer.
 *
 * Rewrites `../../../../../script.js`, `../../../../../scripts/*.js`, etc. into
 * synchronous `window.__stGetHostModule("...")` lookups (and dynamic `import()`
 * into `Promise.resolve(window.__stGetHostModule("..."))`), while preserving
 * sibling extension modules (e.g. `../lib/jsoneditor.js`) for bundle resolution.
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 */

const KNOWN_HOST_MODULES = new Set<string>([
  'script.js',
  'lib/eventemitter.js',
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
  'scripts/chats.js',
  'scripts/authors-note.js',
  'scripts/PromptManager.js',
  'scripts/reasoning.js',
  'scripts/sse-stream.js',
  'scripts/personas.js',
  'scripts/slash-commands.js',
  'scripts/slash-commands/SlashCommand.js',
  'scripts/slash-commands/SlashCommandArgument.js',
  'scripts/slash-commands/SlashCommandCommonEnumsProvider.js',
  'scripts/slash-commands/SlashCommandEnumValue.js',
  'scripts/slash-commands/SlashCommandParser.js',
  'scripts/popup.js',
  'scripts/tokenizers.js',
  'scripts/templates.js',
  'scripts/variables.js',
  'scripts/constants.js',
  'scripts/tags.js',
  'scripts/custom-request.js',
  'scripts/util/AccountStorage.js',
  'scripts/util/SimpleMutex.js',
]);

/**
 * Normalizes a SillyTavern host module specifier (e.g. `../../../../../scripts/extensions.js`
 * or `/script.js`) to its canonical key, or returns `null` for sibling extension files
 * (e.g. `../lib/jsoneditor.js`, `./helper.js`).
 */
export function canonicalizeHostModulePath(specifier: string): string | null {
  const clean = specifier.trim().split(/[?#]/, 1)[0];
  if (!clean) return null;
  if (clean.includes('/scripts/extensions/third-party/') || clean.startsWith('scripts/extensions/third-party/')) {
    return null;
  }
  if (clean.includes('${')) return null;

  let path = clean;
  if (path.startsWith('../../../') || path.startsWith('/')) {
    while (path.startsWith('../')) path = path.slice(3);
    if (path.startsWith('/')) path = path.slice(1);
    if (path === 'regex/engine.js') path = 'scripts/extensions/regex/engine.js';
    if (KNOWN_HOST_MODULES.has(path)) return path;
    if (KNOWN_HOST_MODULES.has(`scripts/${path}`)) return `scripts/${path}`;
    return null;
  }

  if (path.startsWith('../../')) {
    while (path.startsWith('../')) path = path.slice(3);
    if (path === 'regex/engine.js') path = 'scripts/extensions/regex/engine.js';
    if (KNOWN_HOST_MODULES.has(path)) return path;
    return null;
  }

  // Single `../` or `./` only maps to host if it explicitly targets `scripts/` or `script.js`
  if (path.startsWith('./scripts/') || path === './script.js') {
    const stripped = path.slice(2);
    return KNOWN_HOST_MODULES.has(stripped) ? stripped : null;
  }
  return null;
}

function isIdentChar(ch: string): boolean {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return (
    (c >= 48 && c <= 57) ||
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    c === 95 ||
    c === 36
  );
}

interface TextEdit {
  start: number;
  end: number;
  replacement: string;
}

function skipWhitespaceAndComments(src: string, pos: number): number {
  let i = pos;
  const len = src.length;
  while (i < len) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      i += 2;
      while (i < len && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    break;
  }
  return i;
}

function readQuotedString(src: string, start: number): { value: string; end: number } | null {
  const quote = src[start];
  if (quote !== '"' && quote !== "'" && quote !== '`') return null;
  let i = start + 1;
  const len = src.length;
  let value = '';
  while (i < len) {
    const ch = src[i];
    if (ch === '\\') {
      value += src.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (quote === '`' && ch === '$' && src[i + 1] === '{') {
      // Dynamic template interpolation cannot be resolved statically
      return null;
    }
    if (ch === quote) {
      return { value, end: i + 1 };
    }
    value += ch;
    i += 1;
  }
  return null;
}

function skipStringLiteral(src: string, start: number): number {
  const quote = src[start];
  let i = start + 1;
  const len = src.length;
  while (i < len) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    i += 1;
  }
  return len;
}

function skipTemplateLiteral(src: string, start: number): number {
  let i = start + 1;
  const len = src.length;
  let depth = 0;
  while (i < len) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (depth === 0 && ch === '`') return i + 1;
    if (ch === '$' && src[i + 1] === '{') {
      depth += 1;
      i += 2;
      continue;
    }
    if (depth > 0) {
      if (ch === '"' || ch === "'") {
        i = skipStringLiteral(src, i);
        continue;
      }
      if (ch === '`') {
        i = skipTemplateLiteral(src, i);
        continue;
      }
      if (ch === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < len && src[i] !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i += 1;
        i += 2;
        continue;
      }
      if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
      }
    }
    i += 1;
  }
  return len;
}

interface ParsedImportStmt {
  start: number;
  end: number;
  isExport: boolean;
  isDynamic: boolean;
  clause: string;
  specifier: string;
}

function scanImportStatements(source: string): ParsedImportStmt[] {
  const results: ParsedImportStmt[] = [];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source[i];
    if (ch === '"' || ch === "'") {
      i = skipStringLiteral(source, i);
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(source, i);
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    const prev = i > 0 ? source[i - 1] : '';
    const canStartKeyword = !isIdentChar(prev) && prev !== '.';

    if (canStartKeyword && source.startsWith('import', i) && !isIdentChar(source[i + 6] ?? '')) {
      const afterKw = skipWhitespaceAndComments(source, i + 6);
      // Dynamic import("...") / import(`...`)
      if (source[afterKw] === '(') {
        const argStart = skipWhitespaceAndComments(source, afterKw + 1);
        const q = readQuotedString(source, argStart);
        if (q) {
          const afterArg = skipWhitespaceAndComments(source, q.end);
          if (source[afterArg] === ')') {
            results.push({
              start: i,
              end: afterArg + 1,
              isExport: false,
              isDynamic: true,
              clause: '',
              specifier: q.value,
            });
            i = afterArg + 1;
            continue;
          }
        }
        i = afterKw + 1;
        continue;
      }

      // Skip `import.meta`
      if (source[afterKw] === '.') {
        i = afterKw + 1;
        continue;
      }

      // Side-effect static import: `import "..."`
      const directQ = readQuotedString(source, afterKw);
      if (directQ && directQ.value !== '`') {
        let end = directQ.end;
        const afterStr = skipWhitespaceAndComments(source, end);
        if (source[afterStr] === ';') end = afterStr + 1;
        results.push({
          start: i,
          end,
          isExport: false,
          isDynamic: false,
          clause: '',
          specifier: directQ.value,
        });
        i = end;
        continue;
      }

      // Static import with clause: `import <clause> from "..."`
      let j = afterKw;
      let braceDepth = 0;
      let foundFrom = false;
      while (j < len) {
        const c = source[j];
        if (c === '{') braceDepth += 1;
        else if (c === '}') braceDepth = Math.max(0, braceDepth - 1);
        else if (c === ';' && braceDepth === 0) break;
        else if (c === '"' || c === "'") break;
        else if (
          braceDepth === 0 &&
          !isIdentChar(source[j - 1] ?? '') &&
          source.startsWith('from', j) &&
          !isIdentChar(source[j + 4] ?? '')
        ) {
          const specPos = skipWhitespaceAndComments(source, j + 4);
          const specQ = readQuotedString(source, specPos);
          if (specQ && source[specPos] !== '`') {
            const clause = source.slice(afterKw, j).trim();
            let end = specQ.end;
            const afterStr = skipWhitespaceAndComments(source, end);
            if (source[afterStr] === ';') end = afterStr + 1;
            results.push({
              start: i,
              end,
              isExport: false,
              isDynamic: false,
              clause,
              specifier: specQ.value,
            });
            i = end;
            foundFrom = true;
            break;
          }
        }
        j += 1;
      }
      if (foundFrom) continue;
    }

    if (canStartKeyword && source.startsWith('export', i) && !isIdentChar(source[i + 6] ?? '')) {
      const afterKw = skipWhitespaceAndComments(source, i + 6);
      if (source[afterKw] === '{' || source[afterKw] === '*') {
        let j = afterKw;
        let braceDepth = 0;
        let foundFrom = false;
        while (j < len) {
          const c = source[j];
          if (c === '{') braceDepth += 1;
          else if (c === '}') braceDepth = Math.max(0, braceDepth - 1);
          else if (c === ';' && braceDepth === 0) break;
          else if (
            braceDepth === 0 &&
            !isIdentChar(source[j - 1] ?? '') &&
            source.startsWith('from', j) &&
            !isIdentChar(source[j + 4] ?? '')
          ) {
            const specPos = skipWhitespaceAndComments(source, j + 4);
            const specQ = readQuotedString(source, specPos);
            if (specQ && source[specPos] !== '`') {
              const clause = source.slice(afterKw, j).trim();
              let end = specQ.end;
              const afterStr = skipWhitespaceAndComments(source, end);
              if (source[afterStr] === ';') end = afterStr + 1;
              results.push({
                start: i,
                end,
                isExport: true,
                isDynamic: false,
                clause,
                specifier: specQ.value,
              });
              i = end;
              foundFrom = true;
              break;
            }
          }
          j += 1;
        }
        if (foundFrom) continue;
      }
    }

    i += 1;
  }

  return results;
}

function buildNamedDestructure(rawBraces: string): string {
  const inner = rawBraces.trim().slice(1, -1).trim();
  if (!inner) return '{}';
  const parts = inner
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((item) => item.replace(/\s+as\s+/, ': '));
  return `{${parts.join(',')}}`;
}

function buildStaticBinding(clause: string, targetExpr: string, tmpName: string): string {
  const trimmed = clause.trim();
  if (!trimmed) return `void ${targetExpr};`;

  if (trimmed.startsWith('*')) {
    const match = /^\*\s*as\s+([A-Za-z_$][\w$]*)$/.exec(trimmed);
    if (match) return `const ${match[1]}=${targetExpr};`;
    return `void ${targetExpr};`;
  }

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return `const ${buildNamedDestructure(trimmed)}=${targetExpr};`;
  }

  const braceIdx = trimmed.indexOf('{');
  const starIdx = trimmed.indexOf('*');
  if (braceIdx > 0) {
    const defName = trimmed.slice(0, braceIdx).replace(/,\s*$/, '').trim();
    const named = buildNamedDestructure(trimmed.slice(braceIdx));
    return `const ${tmpName}=${targetExpr};const ${defName}=${tmpName}.default??${tmpName};const ${named}=${tmpName};`;
  }
  if (starIdx > 0) {
    const defName = trimmed.slice(0, starIdx).replace(/,\s*$/, '').trim();
    const nsMatch = /^\*\s*as\s+([A-Za-z_$][\w$]*)$/.exec(trimmed.slice(starIdx).trim());
    if (nsMatch) {
      return `const ${nsMatch[1]}=${targetExpr};const ${defName}=${nsMatch[1]}.default??${nsMatch[1]};`;
    }
  }

  return `const ${tmpName}=${targetExpr};const ${trimmed}=${tmpName}.default??${tmpName};`;
}

function buildReexportBinding(clause: string, targetExpr: string, tmpName: string): string | null {
  const trimmed = clause.trim();
  if (trimmed.startsWith('*')) {
    const match = /^\*\s*as\s+([A-Za-z_$][\w$]*)$/.exec(trimmed);
    if (!match) return null;
    return `const ${tmpName}=${targetExpr};export{${tmpName} as ${match[1]}};`;
  }
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return 'export{};';
  const lines: string[] = [`const ${tmpName}=${targetExpr};`];
  const exportsList: string[] = [];
  inner
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .forEach((part, idx) => {
      const m = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);
      if (!m) return;
      const orig = m[1];
      const alias = m[2] ?? m[1];
      const local = `${tmpName}_${idx}`;
      lines.push(`const ${local}=${tmpName}.${orig};`);
      exportsList.push(`${local} as ${alias}`);
    });
  if (exportsList.length === 0) return 'export{};';
  lines.push(`export{${exportsList.join(',')}};`);
  return lines.join('');
}

/**
 * Discovers unique relative sibling imports (`./` or `../`) that are NOT
 * SillyTavern host modules so the installer can fetch companion JS files.
 */
export function discoverRelativeImports(source: string): string[] {
  const seen = new Set<string>();
  for (const stmt of scanImportStatements(source)) {
    const spec = stmt.specifier.trim();
    if (!spec.startsWith('./') && !spec.startsWith('../')) continue;
    if (canonicalizeHostModulePath(spec) !== null) continue;
    seen.add(spec);
  }
  return Array.from(seen);
}

export interface RewriteExtensionOptions {
  resolveSiblingUrl?: (specifier: string) => string | null;
}

/**
 * Rewrites SillyTavern host imports and optional sibling module imports inside
 * an extension ES module source string so it can boot cleanly inside an isolated
 * `<iframe sandbox="allow-scripts">` via `blob:` module URL.
 */
export function rewriteExtensionModuleSource(
  source: string,
  options: RewriteExtensionOptions = {},
): string {
  if (!source.includes('import') && !source.includes('export')) return source;
  const stmts = scanImportStatements(source);
  if (stmts.length === 0) return source;

  const edits: TextEdit[] = [];
  let tmpCounter = 0;

  for (const stmt of stmts) {
    const canon = canonicalizeHostModulePath(stmt.specifier);
    if (canon) {
      const expr = `window.__stGetHostModule(${JSON.stringify(canon)})`;
      if (stmt.isDynamic) {
        edits.push({
          start: stmt.start,
          end: stmt.end,
          replacement: `Promise.resolve(${expr})`,
        });
      } else if (stmt.isExport) {
        const tmpName = `__ub_re_${tmpCounter++}`;
        const rep = buildReexportBinding(stmt.clause, expr, tmpName);
        if (rep !== null) {
          edits.push({ start: stmt.start, end: stmt.end, replacement: rep });
        }
      } else {
        const tmpName = `__ub_mod_${tmpCounter++}`;
        edits.push({
          start: stmt.start,
          end: stmt.end,
          replacement: buildStaticBinding(stmt.clause, expr, tmpName),
        });
      }
      continue;
    }

    if (stmt.specifier.startsWith('./') || stmt.specifier.startsWith('../')) {
      const mappedUrl = options.resolveSiblingUrl?.(stmt.specifier) ?? null;
      if (mappedUrl) {
        if (stmt.isDynamic) {
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: `import(${JSON.stringify(mappedUrl)})`,
          });
        } else if (stmt.isExport) {
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: `export ${stmt.clause} from ${JSON.stringify(mappedUrl)};`,
          });
        } else {
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: stmt.clause
              ? `import ${stmt.clause} from ${JSON.stringify(mappedUrl)};`
              : `import ${JSON.stringify(mappedUrl)};`,
          });
        }
      } else {
        const fallbackExpr = `window.__stGetOptionalModule(${JSON.stringify(stmt.specifier)})`;
        if (stmt.isDynamic) {
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: `Promise.resolve(${fallbackExpr})`,
          });
        } else if (stmt.isExport) {
          const tmpName = `__ub_opt_re_${tmpCounter++}`;
          const rep = buildReexportBinding(stmt.clause, fallbackExpr, tmpName);
          if (rep !== null) {
            edits.push({ start: stmt.start, end: stmt.end, replacement: rep });
          }
        } else {
          const tmpName = `__ub_opt_${tmpCounter++}`;
          edits.push({
            start: stmt.start,
            end: stmt.end,
            replacement: buildStaticBinding(stmt.clause, fallbackExpr, tmpName),
          });
        }
      }
    }
  }

  if (edits.length === 0) return source;
  let output = '';
  let cursor = 0;
  for (const edit of edits) {
    output += source.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  output += source.slice(cursor);
  return output;
}
