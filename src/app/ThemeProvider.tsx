import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import {
  BUILTIN_THEME_ORDER, resolveThemeTokens, tokensToCssVariables,
  type BuiltinThemeId, type ThemeOverrides, type ThemeTokens,
} from '@core/theme/tokens.js';
import { themeLoadsResources, type ParsedThemeImport } from '@core/theme/stThemeImport.js';
import type { StoragePort } from '@core/ports/index.js';

interface PersistedThemeState {
  presetId: BuiltinThemeId;
  overrides: ThemeOverrides;
  source?: Record<string, unknown>;
}
interface ThemeContextValue extends PersistedThemeState {
  tokens: ThemeTokens;
  setPresetId: (presetId: BuiltinThemeId) => void;
  updateOverrides: (patch: ThemeOverrides) => void;
  resetOverrides: () => void;
  importTheme: (theme: ParsedThemeImport) => void;
  persistenceProblem: string;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const THEME_COLLECTION = 'settings';
const THEME_RECORD_ID = 'theme_v1';
const CUSTOM_STYLE_ELEMENT_ID = 'unbound-user-custom-css';

function withPreset(state: PersistedThemeState, presetId: BuiltinThemeId): PersistedThemeState {
  // Switch palette without changing the user's typography, shape or custom CSS.
  const overrides = Object.fromEntries(Object.entries(state.overrides).filter(([key]) =>
    /^(font|reading|radius|paragraphGap|customCss)/.test(key),
  ));
  return { ...state, presetId, overrides };
}

export const ThemeProvider: React.FC<{
  storage: StoragePort | null;
  children: React.ReactNode;
}> = ({ storage, children }) => {
  const [state, setState] = useState<PersistedThemeState>({ presetId: 'paper', overrides: {} });
  const [persistenceProblem, setProblem] = useState('');
  const current = useRef(state);
  const pending = useRef(Promise.resolve());
  const restore = useRef<Promise<PersistedThemeState | undefined>>(Promise.resolve(undefined));
  const revision = useRef(0);

  useEffect(() => {
    if (!storage) return;
    let active = true;
    const expected = revision.current;
    restore.current = storage.get(THEME_COLLECTION, THEME_RECORD_ID).then((record) => {
      if (!active) return;
      const presetId = record?.payload.presetId as BuiltinThemeId;
      const overrides = record?.payload.overrides;
      const source = record?.payload.source;
      const saved: PersistedThemeState = {
        presetId: BUILTIN_THEME_ORDER.includes(presetId) ? presetId : 'paper',
        overrides: overrides && typeof overrides === 'object' ? overrides : {},
        source: source && typeof source === 'object' ? source as Record<string, unknown> : undefined,
      };
      if (revision.current === expected) {
        current.current = saved;
        setState(saved);
      }
      return saved;
    }).catch(() => {
      if (active) setProblem('外观读取失败，本次调整仅供预览。请重新打开应用后再试。');
      return undefined;
    });
    return () => { active = false; };
  }, [storage]);

  // Show each change immediately. A slow first read or earlier write may finish after a
  // later user action, so compose changes in order and publish only the latest snapshot.
  const commit = useCallback((apply: (old: PersistedThemeState) => PersistedThemeState) => {
    const version = ++revision.current;
    current.current = apply(current.current);
    setState(current.current);
    if (!storage) return;
    const base = restore.current;
    const result = base.then((old) => old ? apply(old) : undefined);
    restore.current = result;
    pending.current = pending.current.then(async () => {
      const next = await result;
      if (!next || version !== revision.current) return;
      current.current = next;
      setState(next);
      try {
        await storage.put(THEME_COLLECTION, THEME_RECORD_ID, { ...next });
        if (version === revision.current) setProblem('');
      } catch {
        if (version === revision.current) setProblem('外观未保存。请检查本机存储后重新调整。');
      }
    });
  }, [storage]);

  const tokens = useMemo(() => resolveThemeTokens(state.presetId, state.overrides), [state]);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = tokens.id;
    root.style.colorScheme = tokens.colorScheme;
    const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeColorMeta) themeColorMeta.content = tokens.bgCanvas;
    const vars = tokensToCssVariables(tokens);
    for (const [key, value] of Object.entries(vars)) {
      if (themeLoadsResources(value)) root.style.removeProperty(key);
      else root.style.setProperty(key, value);
    }
    let styleEl = document.getElementById(CUSTOM_STYLE_ELEMENT_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = CUSTOM_STYLE_ELEMENT_ID;
      document.head.appendChild(styleEl);
    }
    const safeCustomCss = themeLoadsResources(tokens.customCss) ? '' : tokens.customCss;
    styleEl.textContent = safeCustomCss;
    // Always keep user/theme custom CSS at the very end of <head> so beauty packs naturally win
    // over lazy-loaded component stylesheets without requiring `!important`.
    if (styleEl.parentElement === document.head && document.head.lastElementChild !== styleEl) {
      document.head.appendChild(styleEl);
    }
    if (!safeCustomCss.trim() || typeof MutationObserver === 'undefined') return;
    let reappending = false;
    const observer = new MutationObserver(() => {
      if (reappending) return;
      const el = document.getElementById(CUSTOM_STYLE_ELEMENT_ID);
      if (el && el.parentElement === document.head && document.head.lastElementChild !== el) {
        reappending = true;
        document.head.appendChild(el);
        reappending = false;
      }
    });
    observer.observe(document.head, { childList: true });
    return () => observer.disconnect();
  }, [tokens]);

  const setPresetId = useCallback((presetId: BuiltinThemeId) => {
    if (BUILTIN_THEME_ORDER.includes(presetId)) commit((old) => withPreset(old, presetId));
  }, [commit]);
  const updateOverrides = useCallback((patch: ThemeOverrides) => {
    commit((old) => ({ ...old, overrides: { ...old.overrides, ...patch } }));
  }, [commit]);
  const resetOverrides = useCallback(() => {
    commit(({ presetId }) => ({ presetId, overrides: {} }));
  }, [commit]);
  const importTheme = useCallback((theme: ParsedThemeImport) => {
    commit((old) => {
      const base = theme.presetId ? withPreset(old, theme.presetId) : old;
      return {
        presetId: base.presetId,
        overrides: { ...base.overrides, ...theme.overrides },
        source: theme.raw,
      };
    });
  }, [commit]);

  const value = useMemo<ThemeContextValue>(() => ({
    ...state, tokens, setPresetId, updateOverrides, resetOverrides, importTheme, persistenceProblem,
  }), [state, tokens, setPresetId, updateOverrides, resetOverrides, importTheme, persistenceProblem]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
