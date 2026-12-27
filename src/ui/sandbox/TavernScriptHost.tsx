/**
 * TavernScriptHost (Stage 7E+) — Persistent sandboxed runtime iframe executing:
 *   - Standalone global scripts (`tavernHelperScript` / `rawScript`)
 *   - Active global preset's embedded `tavern_helper.scripts` (e.g. floating menus / consoles)
 *   - On-demand `<<taskjs>>` script tasks
 *
 * Key upgrades:
 *   - Real offline jQuery 3.7.1, Lodash 4.18.1 & FontAwesome 6 icons + full SillyTavern DOM mounts
 *     (`#movingDivs`, `#extensions_settings`, `#extensionsMenu`, `#chat`, `#form_sheld`).
 *   - Single stable `createPortal(..., document.body)` mount: toggling the floating panel
 *     NEVER unmounts or reloads the `<iframe>`, preserving full live script state!
 *   - Auto-detects mounted floating UI elements via `MutationObserver` and exposes them to
 *     Theater so users can open/close preset floating menus with 1 tap.
 *
 * Security model:
 *   - SillyTavern-compatible same-process iframe (`sandbox="allow-scripts allow-same-origin"`).
 *   - Plaintext API Keys NEVER enter WebView/browser JS — `generate()` / `generateRaw()` are
 *     proxied through host `StreamHttpPort` with origin-bound native credential injection.
 */

import {
  forwardRef,
  useCallback,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '@app/ThemeProvider.js';
import type { StreamHttpPort } from '@core/ports/index.js';
import type { ChatTurnMessage } from '@core/tavern/chatJsonl.js';
import type { TavernScriptButton } from '@core/tavern/pluginImporter.js';
import {
  ST_EXTENSION_HOST_DOM_HTML,
  tokensToSmartThemeCssVars,
} from '@core/tavern/stExtensionHostRuntime.js';
import {
  buildTavernBridgeBootstrapScript,
  rewriteScriptParentAccess,
  type TavernExecutableScript,
  type TavernHostEventName,
  type TavernHostRpcRequest,
  type TavernHostRpcResponse,
} from '@core/tavern/tavernHostRuntime.js';
import { tokensToCssVariables } from '@core/theme/tokens.js';
import {
  FONTAWESOME_CSS_INLINE,
  JQUERY_RAW,
  LODASH_RAW,
} from './offlineVendorAssets.js';

export interface TavernScriptHostHandle {
  emitEvent: (eventName: TavernHostEventName | string, payload?: unknown) => void;
  triggerButton: (scriptId: string, buttonName: string) => void;
  runTaskJs: (taskId: string, code: string) => Promise<{ ok: boolean; result?: string; error?: string }>;
  runPromptReadyHooks: (
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  ) => Promise<{
    messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    extensionPrompts?: Array<{ key: string; value: string; position?: number; depth?: number }>;
  } | null>;
  runFetchIntercept: (
    requestBody: Record<string, unknown>,
  ) => Promise<{ interceptId: string; body: Record<string, unknown> | null } | null>;
  pushFetchStreamChunk: (
    interceptId: string,
    delta: { contentDelta?: string; reasoningDelta?: string; model?: string },
  ) => void;
  endFetchStream: (
    interceptId: string,
    info?: {
      model?: string;
      finishReason?: string;
      promptTokens?: number;
      completionTokens?: number;
      error?: string;
    },
  ) => void;
  runFinalRequestProcessing: (
    script: string,
    request: Record<string, unknown>,
  ) => Promise<Record<string, unknown> | null>;
  runOutputPreprocessing: (script: string, buffer: string) => Promise<string | null>;
  openModal: (title: string) => void;
  closeModal: () => void;
}

export interface ScriptFloatingUiState {
  hasVisibleUi: boolean;
  hasOpenPanel: boolean;
  isSelfManagedOverlay: boolean;
  isOverlayOpen?: boolean;
  label: string;
  avatarUrl: string;
}

export interface TavernScriptHostProps {
  scripts: TavernExecutableScript[];
  sessionVars: Record<string, string>;
  sessionId?: string;
  chatMessages?: ChatTurnMessage[];
  charName: string;
  userName: string;
  presetName?: string;
  activePresetRaw?: Record<string, unknown>;
  extensionSettings?: Record<string, unknown>;
  virtualStorage?: Record<string, string>;
  allowExternalCdn?: boolean;
  http?: StreamHttpPort;
  hostBridge: (req: TavernHostRpcRequest) => Promise<TavernHostRpcResponse>;
  onScriptLog?: (entry: { source: string; level: 'info' | 'warn' | 'error'; message: string }) => void;
  onDynamicButtons?: (scriptId: string, buttons: TavernScriptButton[]) => void;
  onFloatingUiChange?: (state: ScriptFloatingUiState) => void;
}

const SCRIPT_HOST_CSP_OPEN =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: https: data:; style-src 'unsafe-inline' https: data: blob:; img-src https: http: data: blob:; font-src https: data: blob:; media-src https: data: blob:; connect-src https: http: data: blob:; form-action 'none'; base-uri 'none';";
const SCRIPT_HOST_CSP_LOCAL =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: data:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none';";

function escapeInlineScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

export const TavernScriptHost = forwardRef<TavernScriptHostHandle, TavernScriptHostProps>(
  function TavernScriptHost(
    {
      scripts,
      sessionVars,
      sessionId = '',
      chatMessages = [],
      charName,
      userName,
      presetName = 'default',
      activePresetRaw,
      extensionSettings,
      virtualStorage,
      allowExternalCdn = true,
      http,
      hostBridge,
      onScriptLog,
      onFloatingUiChange,
    },
    ref,
  ) {
    const hostId = useId();
    const { tokens } = useTheme();
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const channelRef = useRef<MessagePort | null>(null);
    const readyRef = useRef(false);
    const queuedEventsRef = useRef<Array<Record<string, unknown>>>([]);
    const pendingExecsRef = useRef<
      Map<string, (res: { ok: boolean; result?: string; error?: string }) => void>
    >(new Map());
    const pendingFinalReqRef = useRef<
      Map<string, (res: Record<string, unknown> | null) => void>
    >(new Map());
    const pendingOutputPrepRef = useRef<
      Map<string, (res: string | null) => void>
    >(new Map());
    const pendingPromptReadyRef = useRef<
      Map<
        string,
        (
          res: {
            messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
            extensionPrompts?: Array<{ key: string; value: string; position?: number; depth?: number }>;
          } | null,
        ) => void
      >
    >(new Map());
    const pendingFetchInterceptRef = useRef<
      Map<
        string,
        (res: { interceptId: string; body: Record<string, unknown> | null } | null) => void
      >
    >(new Map());
    const execCounterRef = useRef(0);
    const hasVisibleUiRef = useRef(false);
    const hasOpenPanelRef = useRef(false);
    const isSelfManagedRef = useRef(false);
    const userOpenedOverlayRef = useRef(false);
    const lastFloatingUiRef = useRef<ScriptFloatingUiState>({
      hasVisibleUi: false,
      hasOpenPanel: false,
      isSelfManagedOverlay: false,
      isOverlayOpen: false,
      label: '',
      avatarUrl: '',
    });
    const openedAtRef = useRef(0);
    const autoOpenTimerRef = useRef<number | null>(null);

    const [modalTitle, setModalTitle] = useState<string | null>(null);
    const modalOpenRef = useRef(false);
    modalOpenRef.current = Boolean(modalTitle);
    const [isSelfManagedOverlay, setIsSelfManagedOverlay] = useState(false);
    const bodyWrapRef = useRef<HTMLDivElement | null>(null);

    useLayoutEffect(() => {
      onFloatingUiChangeRef.current?.({
        ...lastFloatingUiRef.current,
        isOverlayOpen: Boolean(modalTitle),
      });
    }, [modalTitle]);

    const latestVarsRef = useRef(sessionVars);
    const latestTokensRef = useRef(tokens);
    const hostBridgeRef = useRef(hostBridge);
    hostBridgeRef.current = hostBridge;
    const httpRef = useRef(http);
    httpRef.current = http;
    const onScriptLogRef = useRef(onScriptLog);
    onScriptLogRef.current = onScriptLog;
    const onFloatingUiChangeRef = useRef(onFloatingUiChange);
    onFloatingUiChangeRef.current = onFloatingUiChange;

    const scriptsKey = useMemo(
      () =>
        `${allowExternalCdn ? 'cdn' : 'local'}|${presetName}|` +
        scripts
          .map((s) => `${s.id}:${s.content.length}:${s.styleContent?.length ?? 0}`)
          .join('|'),
      [allowExternalCdn, presetName, scripts],
    );
    const initialVarsRef = useRef(sessionVars);
    const initialTokensRef = useRef(tokens);
    const initialCharRef = useRef(charName);
    const initialUserRef = useRef(userName);
    const initialSessionIdRef = useRef(sessionId);
    const initialPresetRawRef = useRef(activePresetRaw);
    initialPresetRawRef.current = activePresetRaw;
    const initialExtSettingsRef = useRef(extensionSettings);
    initialExtSettingsRef.current = extensionSettings;
    const initialVirtualStorageRef = useRef(virtualStorage);
    initialVirtualStorageRef.current = virtualStorage;

    const postToIframe = useCallback((msg: Record<string, unknown>) => {
      if (readyRef.current && channelRef.current) {
        channelRef.current.postMessage(msg);
      } else {
        queuedEventsRef.current.push(msg);
      }
    }, []);

    useLayoutEffect(() => {
      latestVarsRef.current = sessionVars;
      if (readyRef.current && channelRef.current) {
        channelRef.current.postMessage({ type: 'unbound:vars', vars: sessionVars });
      }
    }, [sessionVars]);

    useLayoutEffect(() => {
      latestTokensRef.current = tokens;
      if (readyRef.current && channelRef.current) {
        channelRef.current.postMessage({
          type: 'unbound:theme',
          cssVars: {
            ...tokensToCssVariables(tokens),
            ...tokensToSmartThemeCssVars(tokens),
          },
          colorScheme: tokens.colorScheme,
        });
      }
    }, [tokens]);

    useLayoutEffect(() => {
      if (readyRef.current && channelRef.current) {
        channelRef.current.postMessage({
          type: 'unbound:preset-sync',
          presetName,
          raw: activePresetRaw ?? { preset_settings_openai: presetName },
        });
      }
    }, [activePresetRaw, presetName]);

    useLayoutEffect(() => {
      if (readyRef.current && channelRef.current) {
        channelRef.current.postMessage({
          type: 'unbound:session-sync',
          sessionId,
        });
      }
    }, [sessionId]);

    useLayoutEffect(() => {
      if (readyRef.current && channelRef.current) {
        channelRef.current.postMessage({
          type: 'unbound:chat-sync',
          messages: chatMessages.map((m, idx) => ({
            message_id: idx,
            name: m.name,
            role: m.role,
            is_user: m.role === 'user',
            is_system: m.role === 'system',
            mes: m.content,
            message: m.content,
            swipe_id: m.swipeIndex,
            swipes: m.swipes,
            extra: m.extra ?? {},
          })),
        });
      }
    }, [chatMessages]);

    useLayoutEffect(() => {
      readyRef.current = false;
      hasVisibleUiRef.current = false;
      hasOpenPanelRef.current = false;
      isSelfManagedRef.current = false;
      userOpenedOverlayRef.current = false;
      setIsSelfManagedOverlay(false);
      lastFloatingUiRef.current = {
        hasVisibleUi: false,
        hasOpenPanel: false,
        isSelfManagedOverlay: false,
        isOverlayOpen: false,
        label: '',
        avatarUrl: '',
      };
      onFloatingUiChangeRef.current?.(lastFloatingUiRef.current);
      channelRef.current?.close();
      channelRef.current = null;
      return () => {
        if (autoOpenTimerRef.current !== null) {
          window.clearTimeout(autoOpenTimerRef.current);
          autoOpenTimerRef.current = null;
        }
        channelRef.current?.close();
        channelRef.current = null;
        for (const [, resolve] of pendingExecsRef.current) {
          resolve({ ok: false, error: '脚本宿主已重置' });
        }
        pendingExecsRef.current.clear();
        for (const [, resolve] of pendingFinalReqRef.current) {
          resolve(null);
        }
        pendingFinalReqRef.current.clear();
        for (const [, resolve] of pendingOutputPrepRef.current) {
          resolve(null);
        }
        pendingOutputPrepRef.current.clear();
        for (const [, resolve] of pendingFetchInterceptRef.current) {
          resolve(null);
        }
        pendingFetchInterceptRef.current.clear();
        for (const [, resolve] of pendingPromptReadyRef.current) {
          resolve(null);
        }
        pendingPromptReadyRef.current.clear();
      };
    }, [scriptsKey]);

    useLayoutEffect(() => {
      const onMessage = (event: MessageEvent) => {
        if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
        const data = event.data as Record<string, unknown> | null;
        if (!data || typeof data !== 'object' || data.cardId !== hostId) return;

        if (data.type === 'unbound:resize') {
          const port = event.ports[0];
          if (port) {
            channelRef.current?.close();
            channelRef.current = port;
            readyRef.current = true;
            port.postMessage({ type: 'unbound:vars', vars: latestVarsRef.current });
            port.postMessage({
              type: 'unbound:theme',
              cssVars: {
                ...tokensToCssVariables(latestTokensRef.current),
                ...tokensToSmartThemeCssVars(latestTokensRef.current),
              },
              colorScheme: latestTokensRef.current.colorScheme,
            });
            const queued = queuedEventsRef.current.splice(0);
            for (const item of queued) port.postMessage(item);
          }
          return;
        }

        if (data.type === 'unbound:script-ui-state') {
          const hasVisibleUi = data.hasVisibleUi === true;
          const hasOpenPanel = data.hasOpenPanel === true;
          const selfManaged = data.isSelfManagedOverlay === true;
          const label =
            typeof data.label === 'string' && data.label.trim()
              ? data.label.trim()
              : '脚本浮窗';
          const avatarUrl = typeof data.avatarUrl === 'string' ? data.avatarUrl : '';
          hasVisibleUiRef.current = hasVisibleUi;
          hasOpenPanelRef.current = hasOpenPanel;
          isSelfManagedRef.current = selfManaged;
          setIsSelfManagedOverlay(selfManaged);
          let nextOverlayOpen = modalOpenRef.current;
          // Only auto-sync open state when the user has explicitly interacted with the orb/button,
          // so preset widgets that mount an initially expanded mini-panel don't hijack the stage on load.
          if (selfManaged) {
            if (hasOpenPanel && userOpenedOverlayRef.current) {
              nextOverlayOpen = true;
              setModalTitle((prev) => prev ?? label);
            } else if (!hasOpenPanel && Date.now() - openedAtRef.current > 700) {
              userOpenedOverlayRef.current = false;
              nextOverlayOpen = false;
              setModalTitle(null);
            }
          }
          lastFloatingUiRef.current = {
            hasVisibleUi,
            hasOpenPanel,
            isSelfManagedOverlay: selfManaged,
            isOverlayOpen: nextOverlayOpen,
            label,
            avatarUrl,
          };
          onFloatingUiChangeRef.current?.(lastFloatingUiRef.current);
          return;
        }

        if (data.type === 'unbound:rpc' && typeof data.method === 'string') {
          const reqId = typeof data.reqId === 'string' ? data.reqId : '';
          const args = Array.isArray(data.args) ? data.args : [];
          if (data.method === 'proxyFetch' && allowExternalCdn && httpRef.current) {
            const spec = args[0] as
              | { url?: string; method?: string; headers?: Record<string, string>; body?: string }
              | undefined;
            const targetUrl = typeof spec?.url === 'string' ? spec.url : '';
            if (/^https?:\/\//i.test(targetUrl)) {
              void new Promise<TavernHostRpcResponse>((resolve) => {
                let status = 200;
                let headers: Record<string, string> = {};
                let body = '';
                void httpRef.current!
                  .startStream(
                    {
                      url: targetUrl,
                      method: (spec?.method || 'GET').toUpperCase() as
                        | 'GET'
                        | 'POST'
                        | 'PUT'
                        | 'DELETE',
                      headers: spec?.headers ?? {},
                      body: spec?.body,
                      timeoutMs: 30_000,
                    },
                    {
                      onOpen: (ev) => {
                        status = ev.status;
                        headers = ev.headers ?? {};
                      },
                      onChunk: (chunk) => {
                        body += chunk;
                      },
                      onDone: () =>
                        resolve({ reqId, ok: true, result: { status, headers, body } }),
                      onError: (e) =>
                        resolve({ reqId, ok: false, error: e instanceof Error ? e.message : String(e) }),
                    },
                  )
                  .catch((e) =>
                    resolve({ reqId, ok: false, error: e instanceof Error ? e.message : String(e) }),
                  );
              }).then((reply) => {
                if (reqId && channelRef.current) {
                  channelRef.current.postMessage({ type: 'unbound:rpc-reply', ...reply });
                }
              });
              return;
            }
          }
          const req: TavernHostRpcRequest = {
            reqId,
            method: data.method,
            args,
            scriptId: typeof data.scriptId === 'string' ? data.scriptId : undefined,
          };
          void hostBridgeRef.current(req).then((reply) => {
            if (reqId && channelRef.current) {
              channelRef.current.postMessage({ type: 'unbound:rpc-reply', ...reply });
            }
          });
          return;
        }

        if (data.type === 'unbound:exec-result' && typeof data.execId === 'string') {
          const resolver = pendingExecsRef.current.get(data.execId);
          if (resolver) {
            pendingExecsRef.current.delete(data.execId);
            resolver({
              ok: data.ok === true,
              result: typeof data.result === 'string' ? data.result : undefined,
              error: typeof data.error === 'string' ? data.error : undefined,
            });
          }
          return;
        }

        if (data.type === 'unbound:final-request-result' && typeof data.reqId === 'string') {
          const resolver = pendingFinalReqRef.current.get(data.reqId);
          if (resolver) {
            pendingFinalReqRef.current.delete(data.reqId);
            resolver(
              data.ok === true && data.result && typeof data.result === 'object'
                ? (data.result as Record<string, unknown>)
                : null,
            );
          }
          return;
        }

        if (data.type === 'unbound:output-preprocess-result' && typeof data.reqId === 'string') {
          const resolver = pendingOutputPrepRef.current.get(data.reqId);
          if (resolver) {
            pendingOutputPrepRef.current.delete(data.reqId);
            resolver(
              data.ok === true && typeof data.output === 'string' ? data.output : null,
            );
          }
          return;
        }

        if (data.type === 'unbound:fetch-intercept-result' && typeof data.reqId === 'string') {
          const resolver = pendingFetchInterceptRef.current.get(data.reqId);
          if (resolver) {
            pendingFetchInterceptRef.current.delete(data.reqId);
            if (data.ok === true && !data.skipped && data.body && typeof data.body === 'object') {
              resolver({
                interceptId: data.reqId,
                body: data.body as Record<string, unknown>,
              });
            } else {
              resolver(null);
            }
          }
          return;
        }

        if (data.type === 'unbound:prompt-ready-result' && typeof data.reqId === 'string') {
          const resolver = pendingPromptReadyRef.current.get(data.reqId);
          if (resolver) {
            pendingPromptReadyRef.current.delete(data.reqId);
            resolver(
              data.ok === true
                ? {
                    messages: Array.isArray(data.messages)
                      ? (data.messages as Array<{
                          role: 'system' | 'user' | 'assistant';
                          content: string;
                        }>)
                      : undefined,
                    extensionPrompts: Array.isArray(data.extensionPrompts)
                      ? (data.extensionPrompts as Array<{
                          key: string;
                          value: string;
                          position?: number;
                          depth?: number;
                        }>)
                      : undefined,
                  }
                : null,
            );
          }
        }
      };

      window.addEventListener('message', onMessage);
      return () => window.removeEventListener('message', onMessage);
    }, [allowExternalCdn, hostId]);

    useImperativeHandle(
      ref,
      () => ({
        emitEvent: (eventName, payload) => {
          postToIframe({ type: 'unbound:event', eventName, payload });
        },
        triggerButton: (scriptId, buttonName) => {
          postToIframe({
            type: 'unbound:event',
            eventName: `button:${buttonName}`,
            scriptId,
            payload: buttonName,
          });
          if (autoOpenTimerRef.current !== null) {
            window.clearTimeout(autoOpenTimerRef.current);
          }
          openedAtRef.current = Date.now();
          userOpenedOverlayRef.current = true;
          if (hasVisibleUiRef.current && !isSelfManagedRef.current) {
            setModalTitle(buttonName);
          } else {
            autoOpenTimerRef.current = window.setTimeout(() => {
              autoOpenTimerRef.current = null;
              if (
                (isSelfManagedRef.current && hasOpenPanelRef.current) ||
                (!isSelfManagedRef.current && hasVisibleUiRef.current)
              ) {
                setModalTitle(buttonName);
              } else {
                userOpenedOverlayRef.current = false;
              }
            }, 220);
          }
        },
        runTaskJs: (taskId, code) =>
          new Promise((resolve) => {
            const execId = `task_${++execCounterRef.current}`;
            const timer = window.setTimeout(() => {
              if (pendingExecsRef.current.has(execId)) {
                pendingExecsRef.current.delete(execId);
                resolve({ ok: false, error: 'taskjs 执行超时' });
              }
            }, 8000);
            pendingExecsRef.current.set(execId, (res) => {
              window.clearTimeout(timer);
              resolve(res);
            });
            postToIframe({
              type: 'unbound:exec-script',
              execId,
              scriptId: taskId,
              code,
            });
          }),
        runPromptReadyHooks: (messages) =>
          new Promise((resolve) => {
            if (!readyRef.current || !channelRef.current) {
              resolve(null);
              return;
            }
            const reqId = `pr_${++execCounterRef.current}`;
            const timer = window.setTimeout(() => {
              if (pendingPromptReadyRef.current.has(reqId)) {
                pendingPromptReadyRef.current.delete(reqId);
                resolve(null);
              }
            }, 1500);
            pendingPromptReadyRef.current.set(reqId, (res) => {
              window.clearTimeout(timer);
              resolve(res);
            });
            channelRef.current.postMessage({
              type: 'unbound:run-prompt-ready',
              reqId,
              messages,
            });
          }),
        runFetchIntercept: (requestBody) =>
          new Promise((resolve) => {
            if (!readyRef.current || !channelRef.current) {
              resolve(null);
              return;
            }
            const reqId = `fi_${++execCounterRef.current}`;
            const timer = window.setTimeout(() => {
              if (pendingFetchInterceptRef.current.has(reqId)) {
                pendingFetchInterceptRef.current.delete(reqId);
                resolve(null);
              }
            }, 2000);
            pendingFetchInterceptRef.current.set(reqId, (res) => {
              window.clearTimeout(timer);
              resolve(res);
            });
            channelRef.current.postMessage({
              type: 'unbound:run-fetch-intercept',
              reqId,
              body: requestBody,
            });
          }),
        pushFetchStreamChunk: (interceptId, delta) => {
          if (!interceptId || !readyRef.current || !channelRef.current) return;
          channelRef.current.postMessage({
            type: 'unbound:fetch-stream-chunk',
            reqId: interceptId,
            contentDelta: delta.contentDelta,
            reasoningDelta: delta.reasoningDelta,
            model: delta.model,
          });
        },
        endFetchStream: (interceptId, info) => {
          if (!interceptId || !readyRef.current || !channelRef.current) return;
          channelRef.current.postMessage({
            type: 'unbound:fetch-stream-end',
            reqId: interceptId,
            model: info?.model,
            finishReason: info?.finishReason,
            promptTokens: info?.promptTokens,
            completionTokens: info?.completionTokens,
            error: info?.error,
          });
        },
        runFinalRequestProcessing: (script, request) =>
          new Promise((resolve) => {
            if (!readyRef.current || !channelRef.current) {
              resolve(null);
              return;
            }
            const reqId = `frp_${++execCounterRef.current}`;
            const timer = window.setTimeout(() => {
              if (pendingFinalReqRef.current.has(reqId)) {
                pendingFinalReqRef.current.delete(reqId);
                resolve(null);
              }
            }, 4000);
            pendingFinalReqRef.current.set(reqId, (res) => {
              window.clearTimeout(timer);
              resolve(res);
            });
            channelRef.current.postMessage({
              type: 'unbound:run-final-request',
              reqId,
              script,
              request,
            });
          }),
        runOutputPreprocessing: (script, buffer) =>
          new Promise((resolve) => {
            if (!readyRef.current || !channelRef.current) {
              resolve(null);
              return;
            }
            const reqId = `opp_${++execCounterRef.current}`;
            const timer = window.setTimeout(() => {
              if (pendingOutputPrepRef.current.has(reqId)) {
                pendingOutputPrepRef.current.delete(reqId);
                resolve(null);
              }
            }, 2000);
            pendingOutputPrepRef.current.set(reqId, (res) => {
              window.clearTimeout(timer);
              resolve(res);
            });
            channelRef.current.postMessage({
              type: 'unbound:run-output-preprocess',
              reqId,
              script,
              buffer,
            });
          }),
        openModal: (title) => {
          openedAtRef.current = Date.now();
          userOpenedOverlayRef.current = true;
          setModalTitle(title);
          if (isSelfManagedRef.current) {
            postToIframe({ type: 'unbound:open-floating' });
          }
        },
        closeModal: () => {
          userOpenedOverlayRef.current = false;
          if (isSelfManagedRef.current) {
            postToIframe({ type: 'unbound:close-floating' });
          }
          setModalTitle(null);
        },
      }),
      [postToIframe],
    );

    const srcDoc = useMemo(() => {
      const initTokens = initialTokensRef.current;
      const mergedVars = {
        ...tokensToCssVariables(initTokens),
        ...tokensToSmartThemeCssVars(initTokens),
      };
      const cssVars = Object.entries(mergedVars)
        .map(([k, v]) => `${k}: ${v};`)
        .join(' ');
      const bootstrapJs = escapeInlineScript(
        buildTavernBridgeBootstrapScript({
          cardId: hostId,
          initialVars: initialVarsRef.current,
          initialLocalStorage: initialVirtualStorageRef.current ?? {},
          charName: initialCharRef.current,
          userName: initialUserRef.current,
          scriptId: scripts[0]?.id ?? 'tavern_host',
          redefineWindowParent: true,
        }),
      );
      const oaiSeed = escapeInlineScript(
        JSON.stringify(initialPresetRawRef.current ?? { preset_settings_openai: presetName }),
      );
      const extSettingsSeed = escapeInlineScript(
        JSON.stringify(initialExtSettingsRef.current ?? {}),
      );
      const sessionSeed = JSON.stringify(initialSessionIdRef.current ?? '');
      const presetNameSeed = JSON.stringify(presetName);
      const hostIdJson = JSON.stringify(hostId);
      const styleTags = scripts
        .filter((s) => s.styleContent && s.styleContent.trim())
        .map(
          (s) =>
            `<style data-script-id=${JSON.stringify(s.id)}>${escapeInlineStyle(s.styleContent!)}</style>`,
        )
        .join('\n');

      const scriptTags = scripts
        .map((s) => {
          const sid = JSON.stringify(s.id);
          const sname = JSON.stringify(s.name);
          const body = escapeInlineScript(rewriteScriptParentAccess(s.content));
          return `<script>
(function(parent, top){
  try {
    ${body}
  } catch (err) {
    if (typeof window.__ubPostHost === 'function') {
      window.__ubPostHost({
        type: 'unbound:rpc',
        cardId: ${hostIdJson},
        reqId: '',
        method: 'log',
        scriptId: ${sid},
        args: ['error', ${sname} + ': ' + (err && err.message ? err.message : String(err))]
      });
    }
  }
})(window, window);
</script>`;
        })
        .join('\n');

      const uiDetectorScript = `
(function(){
  var HOST_CARD_ID = ${hostIdJson};
  var lastKey = '';
  var observedShadows = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
  var EMPTY_CONTAINERS = {
    '__ub_card_root': 1, 'xb-script-buttons-bar': 1, 'top-settings-holder': 1,
    'rm_extensions_block': 1, 'qr--bar': 1, 'user_avatar_block': 1, 'chat': 1,
    'form_sheld': 1, 'options_button': 1, 'options': 1, 'movingDivs': 1,
    'update_oai_preset': 1, 'extensionsMenuButton': 1, 'extensions_settings': 1,
    'extensions_settings2': 1, 'extensionsMenu': 1
  };
  function inspectShadowRoot(el) {
    var sr = el && el.shadowRoot;
    if (!sr) return null;
    if (observedShadows && !observedShadows.has(sr) && typeof MutationObserver !== 'undefined') {
      observedShadows.add(sr);
      try {
        new MutationObserver(function() { setTimeout(notifyUi, 25); }).observe(sr, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'hidden', 'style', 'open', 'aria-hidden']
        });
      } catch (_) {}
    }
    var orb = sr.querySelector('button.ball, .ball, [data-floating-orb]');
    var dlg = sr.querySelector('.pop, [role="dialog"]');
    var scrim = sr.querySelector('.scrim');
    if (!orb && !dlg) {
      var anyWidget = sr.querySelector('button,input,select,textarea,canvas,iframe');
      if (!anyWidget) return null;
      var srFixed = false;
      try {
        var hostCs = window.getComputedStyle(el);
        if (hostCs.position === 'fixed') srFixed = true;
      } catch (_) {}
      var srPanelOpen = false;
      var srCand = sr.querySelectorAll('div,section,aside,dialog,[id*="panel"],[class*="panel"]');
      for (var si = 0; si < srCand.length; si++) {
        try {
          var srr = srCand[si].getBoundingClientRect();
          var srcs = window.getComputedStyle(srCand[si]);
          if (srr.width > 180 && srr.height > 150 && srcs.display !== 'none' && srcs.visibility !== 'hidden' && Number(srcs.opacity || '1') > 0.05) {
            srPanelOpen = true;
            break;
          }
        } catch (_) {}
      }
      return {
        hasVisibleUi: true,
        hasOpenPanel: srPanelOpen,
        isSelfManagedOverlay: srFixed || srPanelOpen,
        label: el.getAttribute('aria-label') || el.getAttribute('title') || '脚本浮窗',
        avatarUrl: ''
      };
    }
    var orbVisible = Boolean(orb && !orb.hidden);
    var dlgOpen = Boolean(
      (dlg && (dlg.classList.contains('is-open') || dlg.getAttribute('open') !== null)) ||
      (scrim && scrim.classList.contains('is-on'))
    );
    if (!dlgOpen && dlg && !dlg.hidden) {
      try {
        var dr = dlg.getBoundingClientRect();
        var ds = window.getComputedStyle(dlg);
        if (dr.width > 120 && dr.height > 120 && ds.display !== 'none' && ds.visibility !== 'hidden' && Number(ds.opacity || '1') > 0.05) {
          dlgOpen = true;
        }
      } catch (_) {}
    }
    var img = orb ? orb.querySelector('img[src]') : sr.querySelector('img[src]');
    var avatarUrl = img ? (img.getAttribute('src') || '') : '';
    var lbl = (dlg && dlg.getAttribute('aria-label')) ||
      (orb && (orb.getAttribute('aria-label') || orb.getAttribute('title'))) ||
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      '悬浮球';
    return {
      hasVisibleUi: orbVisible || dlgOpen,
      hasOpenPanel: dlgOpen,
      isSelfManagedOverlay: true,
      label: lbl,
      avatarUrl: /^https?:|^data:image\\//i.test(avatarUrl) ? avatarUrl : ''
    };
  }
  function detectFloatingUi() {
    if (!document.body) return { hasVisibleUi: false, hasOpenPanel: false, isSelfManagedOverlay: false, label: '', avatarUrl: '' };
    var hasAnyOrb = false;
    var detectedLabel = '';
    var detectedAvatar = '';
    var hasAnyOpenPanel = false;
    var hasLightWidget = false;
    var kids = document.body.children;
    for (var i = 0; i < kids.length; i++) {
      var el = kids[i];
      var tag = (el.tagName || '').toUpperCase();
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || el.hidden) continue;
      if (el.shadowRoot) {
        var shadowState = inspectShadowRoot(el);
        if (shadowState && (shadowState.hasVisibleUi || shadowState.hasOpenPanel)) {
          return shadowState;
        }
        continue;
      }
      if (EMPTY_CONTAINERS[el.id]) {
        if (el.children.length > 0 && el.id !== 'qr--bar' && el.id !== 'form_sheld' && el.id !== 'user_avatar_block') {
          var innerText = (el.textContent || '').trim();
          var hasWidgets = Boolean(el.querySelector('button,input,select,textarea,canvas,svg,iframe,.inline-drawer,[role="dialog"]'));
          if (innerText.length > 0 || hasWidgets) {
            hasLightWidget = true;
            if (!detectedLabel) detectedLabel = el.getAttribute('aria-label') || el.getAttribute('title') || innerText.slice(0, 12) || '脚本浮窗';
          }
        }
        continue;
      }
      var text = (el.textContent || '').trim();
      var widget = Boolean(el.querySelector('button,input,select,textarea,canvas,svg,iframe,[role="dialog"]'));
      var r = el.getBoundingClientRect();
      try {
        var cs = window.getComputedStyle(el);
        if (cs.position === 'fixed' && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || '1') > 0.05) {
          var isOrb = r.width >= 20 && r.width <= 110 && r.height >= 20 && r.height <= 110;
          var isPanel = r.width > 180 && r.height > 150;
          if (isPanel) {
            hasAnyOpenPanel = true;
            if (!detectedLabel) detectedLabel = el.getAttribute('aria-label') || el.getAttribute('title') || (text.slice(0, 12) || '脚本浮窗');
          } else if (isOrb) {
            hasAnyOrb = true;
            var imgEl = el.querySelector('img[src]');
            var rawSrc = imgEl ? (imgEl.getAttribute('src') || '') : '';
            if (!detectedAvatar && /^https?:|^data:image\\//i.test(rawSrc)) detectedAvatar = rawSrc;
            if (!detectedLabel) detectedLabel = el.getAttribute('aria-label') || el.getAttribute('title') || '悬浮球';
          }
        }
      } catch (_) {}
      if (!hasAnyOrb && !hasAnyOpenPanel && (text.length > 0 || widget || r.height > 8)) {
        hasLightWidget = true;
        if (!detectedLabel) detectedLabel = el.getAttribute('aria-label') || el.getAttribute('title') || text.slice(0, 12) || '脚本浮窗';
      }
    }
    // Deep scan nested light-DOM containers (e.g. #wave-console-root > button.wc-orb, #ryc-backdrop, etc.)
    var deepNodes = document.querySelectorAll('button, [role="button"], [id*="orb"], [class*="orb"], [id*="fab"], [class*="fab"], [id*="console"], [class*="console"], [id*="panel"], [class*="panel"], [id*="backdrop"], [class*="backdrop"], [role="dialog"]');
    for (var di = 0; di < deepNodes.length; di++) {
      var dn = deepNodes[di];
      if (dn.hidden) continue;
      try {
        var dcs = window.getComputedStyle(dn);
        if (dcs.position !== 'fixed' || dcs.display === 'none' || dcs.visibility === 'hidden' || Number(dcs.opacity || '1') <= 0.05) continue;
        var dr = dn.getBoundingClientRect();
        if (dr.width > 180 && dr.height > 150) {
          hasAnyOpenPanel = true;
          if (!detectedLabel) detectedLabel = dn.getAttribute('aria-label') || dn.getAttribute('title') || (dn.textContent || '').trim().slice(0, 12) || '脚本浮窗';
        } else if (dr.width >= 20 && dr.width <= 110 && dr.height >= 20 && dr.height <= 110) {
          hasAnyOrb = true;
          var dImg = dn.querySelector && dn.querySelector('img[src]');
          var dSrc = dImg ? (dImg.getAttribute('src') || '') : '';
          if (!detectedAvatar && /^https?:|^data:image\\//i.test(dSrc)) detectedAvatar = dSrc;
          if (!detectedLabel) detectedLabel = dn.getAttribute('aria-label') || dn.getAttribute('title') || '悬浮球';
        }
      } catch (_) {}
    }
    if (hasAnyOrb || hasAnyOpenPanel) {
      return {
        hasVisibleUi: true,
        hasOpenPanel: hasAnyOpenPanel,
        isSelfManagedOverlay: true,
        label: detectedLabel || '悬浮球',
        avatarUrl: detectedAvatar
      };
    }
    if (hasLightWidget) {
      return {
        hasVisibleUi: true,
        hasOpenPanel: false,
        isSelfManagedOverlay: false,
        label: detectedLabel || '脚本浮窗',
        avatarUrl: ''
      };
    }
    return { hasVisibleUi: false, hasOpenPanel: false, isSelfManagedOverlay: false, label: '', avatarUrl: '' };
  }
  function notifyUi() {
    var st = detectFloatingUi();
    var key = [st.hasVisibleUi ? 1 : 0, st.hasOpenPanel ? 1 : 0, st.isSelfManagedOverlay ? 1 : 0, st.label, st.avatarUrl].join('|');
    if (key !== lastKey) {
      lastKey = key;
      try {
        if (typeof window.__ubPostHost === 'function') {
          window.__ubPostHost({
            type: 'unbound:script-ui-state',
            cardId: HOST_CARD_ID,
            hasVisibleUi: st.hasVisibleUi,
            hasOpenPanel: st.hasOpenPanel,
            isSelfManagedOverlay: st.isSelfManagedOverlay,
            label: st.label,
            avatarUrl: st.avatarUrl
          });
        }
      } catch (_) {}
    }
  }
  if (typeof MutationObserver !== 'undefined' && document.body) {
    new MutationObserver(function() { setTimeout(notifyUi, 40); }).observe(document.body, { childList: true, subtree: true, attributes: true });
  }
  setTimeout(notifyUi, 120);
  setTimeout(notifyUi, 550);
  setTimeout(notifyUi, 1200);
  setTimeout(notifyUi, 2200);
})();`;

      return `<!doctype html><html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${allowExternalCdn ? SCRIPT_HOST_CSP_OPEN : SCRIPT_HOST_CSP_LOCAL}" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<style>${FONTAWESOME_CSS_INLINE}</style>
<style>
  :root { ${cssVars} color-scheme: ${initTokens.colorScheme}; }
  html, body { margin: 0; padding: 10px; background: transparent; color: var(--ub-text-primary); font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", sans-serif; }
</style>
${styleTags}
<script>${escapeInlineScript(JQUERY_RAW)}</script>
<script>${escapeInlineScript(LODASH_RAW)}</script>
<script>window.__ubSessionId = ${sessionSeed}; window.__ubPresetName = ${presetNameSeed}; window.__ubExtensionSettings = ${extSettingsSeed}; window.oai_settings = Object.assign({ preset_settings_openai: ${presetNameSeed} }, ${oaiSeed});</script>
<script>${bootstrapJs}</script>
</head><body><div id="__ub_card_root"></div>${ST_EXTENSION_HOST_DOM_HTML}${scriptTags}<script>${uiDetectorScript}</script></body></html>`;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hostId, scriptsKey]);

    if (typeof document === 'undefined') return null;

    const isOpen = Boolean(modalTitle);
    const useTransparentOverlay = isOpen && isSelfManagedOverlay;

    const handleClose = () => {
      userOpenedOverlayRef.current = false;
      if (isSelfManagedRef.current) {
        postToIframe({ type: 'unbound:close-floating' });
      }
      setModalTitle(null);
    };

    // Single stable portal: NEVER unmount/remount the iframe when opening/closing the floating window!
    return createPortal(
      <div
        className={
          !isOpen
            ? 'ub-script-host-offscreen'
            : useTransparentOverlay
              ? 'ub-script-overlay-transparent'
              : 'ub-script-modal-shade'
        }
        data-testid={isOpen ? 'script-ui-modal' : 'tavern-script-host'}
        role={isOpen ? 'dialog' : undefined}
        aria-modal={isOpen ? true : undefined}
        aria-hidden={isOpen ? undefined : true}
        aria-label={modalTitle ?? undefined}
        onClick={() => {
          if (isOpen && !useTransparentOverlay) handleClose();
        }}
      >
        <div
          className={
            !isOpen
              ? 'ub-script-host-offscreen-inner'
              : useTransparentOverlay
                ? 'ub-script-overlay-inner'
                : 'ub-script-modal-card'
          }
          onClick={(e) => {
            if (isOpen) e.stopPropagation();
          }}
        >
          {isOpen && useTransparentOverlay && (
            <button
              type="button"
              className="ub-script-overlay-close"
              data-testid="btn-close-script-modal"
              aria-label="收起浮窗"
              onClick={handleClose}
            >
              收起
            </button>
          )}
          {isOpen && !useTransparentOverlay && (
            <div className="ub-script-modal-head">
              <strong>{modalTitle}</strong>
              <button
                type="button"
                className="ub-btn ub-btn-ghost"
                data-testid="btn-close-script-modal"
                onClick={handleClose}
              >
                收起
              </button>
            </div>
          )}
          <div
            ref={bodyWrapRef}
            className={
              !isOpen
                ? 'ub-script-host-offscreen-inner'
                : useTransparentOverlay
                  ? 'ub-script-overlay-inner'
                  : 'ub-script-modal-body'
            }
          >
            <iframe
              ref={iframeRef}
              title="脚本运行时与浮窗"
              data-testid="tavern-script-host-iframe"
              sandbox="allow-scripts allow-same-origin"
              referrerPolicy="no-referrer"
              srcDoc={srcDoc}
              style={{
                width: '100%',
                height: '100%',
                minHeight: isOpen && !useTransparentOverlay ? '360px' : undefined,
                border: 'none',
                display: 'block',
                background: 'transparent',
              }}
            />
          </div>
        </div>
      </div>,
      document.body,
    );
  },
);
