/**
 * Prototype-safe variable storage & nested dotted-path helpers for SillyTavern
 * macros, XiaobaiX scheduled tasks, STscript, and TavernHelper bridges.
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 * Preserves literal variable names including `constructor` and `__proto__` as own data.
 */

export function readOwnVar(vars: Record<string, string>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : undefined;
}

export function writeOwnVar(vars: Record<string, string>, key: string, value: string): void {
  Object.defineProperty(vars, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function deleteOwnVar(vars: Record<string, string>, key: string): void {
  if (Object.prototype.hasOwnProperty.call(vars, key)) {
    delete vars[key];
  }
}

export function tryParseJsonContainer(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const first = trimmed[0];
  const last = trimmed[trimmed.length - 1];
  if ((first === '{' && last === '}') || (first === '[' && last === ']')) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function tryParseJsonFragment(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

export function formatVarValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : undefined;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function getOwnChild(node: unknown, key: string): unknown {
  if (Array.isArray(node)) {
    const idx = Number(key);
    if (Number.isInteger(idx) && idx >= 0 && idx < node.length) {
      return node[idx];
    }
    return undefined;
  }
  if (node && typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    return Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : undefined;
  }
  return undefined;
}

/**
 * Reads a flat or nested dotted variable path (`a.b.0.c`) from a string-backed scope map.
 * Literal dotted keys always win over nested traversal so legacy flat maps stay intact.
 */
export function readVariablePath(path: string, vars: Record<string, string>): string | undefined {
  const clean = path.trim();
  if (!clean) return undefined;
  const literal = readOwnVar(vars, clean);
  if (literal !== undefined) return literal;

  const keys = clean.split('.');
  if (keys.length <= 1) return undefined;
  const rootRaw = readOwnVar(vars, keys[0]);
  if (rootRaw === undefined) return undefined;

  let node = tryParseJsonFragment(rootRaw);
  if (node === undefined) return undefined;
  for (let i = 1; i < keys.length; i += 1) {
    node = getOwnChild(node, keys[i]);
    if (node === undefined) return undefined;
  }
  if (node === null) return 'null';
  return formatVarValue(node);
}

/**
 * Writes (or removes when value is null/undefined) a flat or nested dotted path
 * inside a string-backed variable map. Never converts an existing scalar root
 * into an object — falls back to a literal dotted key instead.
 * Returns the root key whose value changed, or null if nothing changed.
 */
export function writeVariablePath(
  path: string,
  value: unknown,
  vars: Record<string, string>,
): string | null {
  const clean = path.trim();
  if (!clean) return null;

  const encodedScalar = formatVarValue(value);
  const existingLiteral = readOwnVar(vars, clean);
  if (existingLiteral !== undefined) {
    if (encodedScalar === undefined) {
      deleteOwnVar(vars, clean);
    } else {
      writeOwnVar(vars, clean, encodedScalar);
    }
    return clean;
  }

  const keys = clean.split('.');
  if (keys.some((k) => !k)) {
    if (encodedScalar === undefined) {
      deleteOwnVar(vars, clean);
    } else {
      writeOwnVar(vars, clean, encodedScalar);
    }
    return clean;
  }

  if (keys.length === 1) {
    if (encodedScalar === undefined) {
      if (readOwnVar(vars, keys[0]) === undefined) return null;
      deleteOwnVar(vars, keys[0]);
    } else {
      writeOwnVar(vars, keys[0], encodedScalar);
    }
    return keys[0];
  }

  const rootKey = keys[0];
  const rootRaw = readOwnVar(vars, rootKey);
  let node: unknown =
    rootRaw !== undefined ? (tryParseJsonFragment(rootRaw) ?? rootRaw) : undefined;

  const trail: Array<{ parent: unknown; key: string }> = [];
  for (let i = 1; i < keys.length; i += 1) {
    if (
      node !== undefined &&
      node !== null &&
      typeof node !== 'object'
    ) {
      // Do not clobber an existing scalar root into an object container.
      if (encodedScalar === undefined) return null;
      writeOwnVar(vars, clean, encodedScalar);
      return clean;
    }
    trail.push({ parent: node, key: keys[i] });
    node = getOwnChild(node, keys[i]);
  }

  if (value === undefined || value === null) {
    if (node === undefined) return null;
  }

  let rebuilt: unknown = value === null ? undefined : value;
  for (let i = trail.length - 1; i >= 0; i -= 1) {
    const { parent, key } = trail[i];
    if (Array.isArray(parent)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0) return null;
      const copy = [...parent];
      if (rebuilt === undefined) {
        if (idx < copy.length) copy.splice(idx, 1);
      } else {
        copy[idx] = rebuilt;
      }
      rebuilt = copy;
    } else {
      const obj: Record<string, unknown> = {};
      if (parent && typeof parent === 'object') {
        for (const [k, v] of Object.entries(parent as Record<string, unknown>)) {
          Object.defineProperty(obj, k, {
            value: v,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
      }
      if (rebuilt === undefined) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) delete obj[key];
      } else {
        Object.defineProperty(obj, key, {
          value: rebuilt,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      rebuilt = obj;
    }
  }

  const encodedRoot = formatVarValue(rebuilt);
  if (encodedRoot === undefined) return null;
  writeOwnVar(vars, rootKey, encodedRoot);
  return rootKey;
}

function formatNumberClean(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}

/**
 * Tavern-compatible addition:
 * - If current value is a JSON array string, appends delta (as number for `numericStep`, string otherwise).
 * - If both sides parse as finite numbers, sums numerically.
 * - Otherwise concatenates strings.
 */
export function applyVariableAddition(
  current: string | undefined,
  delta: string | number,
  numericStep = false,
): unknown {
  const before = current ?? '';
  const leftTrimmed = before.trim();
  const deltaStr = typeof delta === 'number' ? formatNumberClean(delta) : delta;

  if (leftTrimmed.startsWith('[')) {
    const parsed = tryParseJsonContainer(leftTrimmed);
    if (Array.isArray(parsed)) {
      const copy = [...parsed];
      copy.push(numericStep && typeof delta === 'number' ? delta : deltaStr);
      return copy;
    }
  }

  const rightTrimmed = deltaStr.trim();
  const a = leftTrimmed === '' ? 0 : Number(leftTrimmed);
  const b = rightTrimmed === '' ? 0 : Number(rightTrimmed);
  if (Number.isFinite(a) && Number.isFinite(b)) {
    const sum = a + b;
    return Number.isFinite(sum) ? formatNumberClean(sum) : before;
  }
  if (leftTrimmed === '') return before + deltaStr;
  if (Number.isFinite(a)) return (a === 0 ? '' : formatNumberClean(a)) + deltaStr;
  return before + deltaStr;
}

/**
 * Converts a string-backed variable map to a hydrated object for JS bridges
 * (`TavernHelper.getVariables()`).
 */
export function hydrateVariablesMap(vars: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, raw] of Object.entries(vars)) {
    const parsed = tryParseJsonContainer(raw);
    Object.defineProperty(out, k, {
      value: parsed !== undefined ? parsed : raw,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/**
 * Converts a JS object back to a string-backed variable map for persistence.
 */
export function flattenVariablesMap(input: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    const key = k.trim();
    if (!key) continue;
    const encoded = formatVarValue(v);
    if (encoded !== undefined) {
      writeOwnVar(out, key, encoded);
    }
  }
  return out;
}
