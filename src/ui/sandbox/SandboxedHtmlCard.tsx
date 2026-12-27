import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import {
  buildTavernBridgeBootstrapScript,
  rewriteCardParentAccess,
  type TavernHostRpcRequest,
  type TavernHostRpcResponse,
} from '@core/tavern/tavernHostRuntime.js';
import { tokensToCssVariables } from '@core/theme/tokens.js';
import { FONTAWESOME_CSS_INLINE } from './offlineVendorAssets.js';

interface SandboxedHtmlCardProps {
  html: string;
  label?: string;
  sessionVars: Record<string, string>;
  charName?: string;
  userName?: string;
  currentDraft?: string;
  allowExternalCdn?: boolean;
  extensionSettings?: Record<string, unknown>;
  initialLocalStorage?: Record<string, string>;
  onSuggestDraft?: (text: string) => void;
  onReplaceDraft?: (text: string) => void;
  onSendDirect?: (text: string) => void;
  onSaveExtensionSettings?: (next: Record<string, unknown>) => void;
  onSetSessionVar?: (key: string, value: string) => void;
  /** Optional host RPC bridge forwarding TavernHelper / triggerSlash / toastr calls. */
  hostBridge?: (req: TavernHostRpcRequest) => Promise<TavernHostRpcResponse>;
}

const MAX_SAFE_CARD_HEIGHT_PX = 16384;
// Stage 7E Section 1.5: SillyTavern-compatible same-process rendering (`allow-scripts allow-same-origin`).
// Plaintext API Keys NEVER enter WebView/browser JS — UnboundBridge (Keychain/KeyStore) and Vite
// dev proxy inject secrets natively with strict origin binding. Virtualized storage, shadowed
// native bridge globals, and parent rewriting prevent accidental interference with host state.
const SANDBOX_CSP_OPEN =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: data: blob:; style-src 'unsafe-inline' https: data: blob:; img-src https: http: data: blob:; font-src https: data: blob:; media-src https: data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none';";
const SANDBOX_CSP_LOCAL =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none';";

export const SandboxedHtmlCard: React.FC<SandboxedHtmlCardProps> = ({
  html,
  label = '交互前端卡片（沙盒隔离）',
  sessionVars,
  charName,
  userName,
  currentDraft = '',
  allowExternalCdn = true,
  extensionSettings,
  initialLocalStorage,
  onSuggestDraft,
  onReplaceDraft,
  onSendDirect,
  onSaveExtensionSettings,
  onSetSessionVar,
  hostBridge,
}) => {
  const cardId = useId();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(180);
  const { tokens } = useTheme();

  // Snapshot initial tokens/names so switching themes updates CSS vars over MessageChannel
  // instead of tearing down and resetting card interactive state.
  const initialTokensRef = useRef(tokens);
  const initialCharRef = useRef(charName);
  const initialUserRef = useRef(userName);
  const initialDraftRef = useRef(currentDraft);
  const initialExtRef = useRef(extensionSettings);
  const initialLsRef = useRef(initialLocalStorage);
  const latestVars = useRef(sessionVars);
  const latestTokens = useRef(tokens);
  const latestDraftRef = useRef(currentDraft);
  latestDraftRef.current = currentDraft;
  const channel = useRef<MessagePort | null>(null);
  const pendingVarsRef = useRef<Map<string, string>>(new Map());
  const flushTimerRef = useRef<number | null>(null);
  const onSetSessionVarRef = useRef(onSetSessionVar);
  onSetSessionVarRef.current = onSetSessionVar;
  const onReplaceDraftRef = useRef(onReplaceDraft);
  onReplaceDraftRef.current = onReplaceDraft;
  const onSendDirectRef = useRef(onSendDirect);
  onSendDirectRef.current = onSendDirect;
  const onSaveExtRef = useRef(onSaveExtensionSettings);
  onSaveExtRef.current = onSaveExtensionSettings;
  const hostBridgeRef = useRef(hostBridge);
  hostBridgeRef.current = hostBridge;

  const flushPendingVars = () => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (pendingVarsRef.current.size === 0) return;
    const entries = Array.from(pendingVarsRef.current.entries());
    pendingVarsRef.current.clear();
    for (const [key, value] of entries) {
      onSetSessionVarRef.current?.(key, value);
    }
  };

  useLayoutEffect(() => {
    latestVars.current = sessionVars;
    channel.current?.postMessage({ type: 'unbound:vars', vars: sessionVars });
  }, [sessionVars]);

  useLayoutEffect(() => {
    latestTokens.current = tokens;
    channel.current?.postMessage({
      type: 'unbound:theme',
      cssVars: tokensToCssVariables(tokens),
      colorScheme: tokens.colorScheme,
    });
  }, [tokens]);

  useLayoutEffect(() => {
    channel.current?.postMessage({
      type: 'unbound:draft-sync',
      text: currentDraft,
    });
  }, [currentDraft]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    let lastWidth = Math.round(wrap.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const nextWidth = Math.round(
        entries[0]?.contentRect?.width ?? wrap.getBoundingClientRect().width,
      );
      if (Math.abs(nextWidth - lastWidth) >= 1) {
        lastWidth = nextWidth;
        channel.current?.postMessage({ type: 'unbound:remeasure' });
      }
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(
    () => () => {
      flushPendingVars();
      channel.current?.close();
      channel.current = null;
    },
    [html],
  );

  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object' || data.cardId !== cardId) return;

      if (data.type === 'unbound:resize') {
        const port = event.ports[0];
        if (port) {
          channel.current?.close();
          channel.current = port;
          port.postMessage({ type: 'unbound:vars', vars: latestVars.current });
          port.postMessage({
            type: 'unbound:theme',
            cssVars: tokensToCssVariables(latestTokens.current),
            colorScheme: latestTokens.current.colorScheme,
          });
          port.postMessage({ type: 'unbound:draft-sync', text: latestDraftRef.current });
        }
        const nextH = Number(data.height);
        if (Number.isFinite(nextH) && nextH >= 48) {
          const clamped = Math.min(MAX_SAFE_CARD_HEIGHT_PX, Math.max(48, Math.ceil(nextH)));
          setHeight((prev) => (Math.abs(prev - clamped) >= 1 ? clamped : prev));
        }
      } else if (data.type === 'unbound:draft' && typeof data.text === 'string') {
        onSuggestDraft?.(data.text);
      } else if (data.type === 'unbound:set-draft' && typeof data.text === 'string') {
        if (onReplaceDraftRef.current) onReplaceDraftRef.current(data.text);
        else onSuggestDraft?.(data.text);
      } else if (data.type === 'unbound:send-draft' && typeof data.text === 'string') {
        const trimmed = data.text.trim();
        if (trimmed) {
          if (onSendDirectRef.current) onSendDirectRef.current(trimmed);
          else onSuggestDraft?.(trimmed);
        }
      } else if (
        data.type === 'unbound:save-ext-settings' &&
        data.extensionSettings &&
        typeof data.extensionSettings === 'object'
      ) {
        onSaveExtRef.current?.(data.extensionSettings as Record<string, unknown>);
      } else if (
        data.type === 'unbound:setvar' &&
        typeof data.key === 'string' &&
        typeof data.value === 'string'
      ) {
        const key = data.key.trim();
        if (key) {
          pendingVarsRef.current.set(key, data.value);
          if (flushTimerRef.current === null) {
            flushTimerRef.current = window.setTimeout(flushPendingVars, 32);
          }
        }
      } else if (data.type === 'unbound:rpc' && typeof data.method === 'string') {
        const reqId = typeof data.reqId === 'string' ? data.reqId : '';
        const req: TavernHostRpcRequest = {
          reqId,
          method: data.method,
          args: Array.isArray(data.args) ? data.args : [],
          scriptId: typeof data.scriptId === 'string' ? data.scriptId : cardId,
        };
        const bridge = hostBridgeRef.current;
        if (bridge) {
          void bridge(req).then((reply) => {
            if (reqId) {
              channel.current?.postMessage({ type: 'unbound:rpc-reply', ...reply });
            }
          });
        } else if (req.method === 'triggerSlash' && typeof req.args[0] === 'string') {
          if (reqId) {
            channel.current?.postMessage({
              type: 'unbound:rpc-reply',
              reqId,
              ok: true,
              result: '',
            });
          }
        } else if (reqId) {
          channel.current?.postMessage({
            type: 'unbound:rpc-reply',
            reqId,
            ok: true,
            result: undefined,
          });
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [cardId, onSuggestDraft]);

  const srcDoc = useMemo(() => {
    const initTokens = initialTokensRef.current;
    const cssVars = Object.entries(tokensToCssVariables(initTokens))
      .map(([k, v]) => `${k}: ${v};`)
      .join(' ');
    const safeHtml = rewriteCardParentAccess(html);
    const bootstrapJs = buildTavernBridgeBootstrapScript({
      cardId,
      initialVars: latestVars.current,
      initialLocalStorage: initialLsRef.current ?? {},
      initialExtensionSettings: initialExtRef.current ?? {},
      initialDraft: initialDraftRef.current,
      initialColorScheme: initTokens.colorScheme,
      virtualParentBridge: true,
      maxSafeHeightPx: MAX_SAFE_CARD_HEIGHT_PX,
      charName: initialCharRef.current,
      userName: initialUserRef.current,
    });

    const hasViewportMeta = /<meta\s[^>]*name\s*=\s*["']viewport["']/i.test(safeHtml);
    const viewportMeta = hasViewportMeta
      ? ''
      : '<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n';

    const needsFontAwesome = /\bfa(?:s|r|b|l|d|t|k|-[a-z0-9])/i.test(safeHtml);
    const faStyleTag = needsFontAwesome ? `<style>${FONTAWESOME_CSS_INLINE}</style>\n` : '';

    const bridgeBootstrap = `
${viewportMeta}<meta http-equiv="Content-Security-Policy" content="${allowExternalCdn ? SANDBOX_CSP_OPEN : SANDBOX_CSP_LOCAL}" />
${faStyleTag}<style>
  :root { ${cssVars} color-scheme: ${initTokens.colorScheme}; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    max-width: 100%;
    height: auto;
    min-height: 0;
    background: transparent;
    color: var(--ub-text-primary);
    font-family: var(--ub-font-ui);
    box-sizing: border-box;
    overflow: hidden;
  }
  #__ub_card_root {
    display: flow-root;
    padding: 0;
    box-sizing: border-box;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    height: auto;
  }
</style>
<script>
${bootstrapJs}
</script>`;

    const tailGuard =
      '<style id="__ub_card_tail_guard">html, body { height: auto; min-height: 0; overflow: hidden; }</style>';

    if (/<head[^>]*>/i.test(safeHtml)) {
      let wrapped = safeHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${bridgeBootstrap}`);
      if (/<\/head>/i.test(wrapped)) {
        wrapped = wrapped.replace(/<\/head>/i, `${tailGuard}\n</head>`);
      } else {
        wrapped += tailGuard;
      }
      if (/<body[^>]*>/i.test(wrapped) && /<\/body>/i.test(wrapped)) {
        wrapped = wrapped
          .replace(/<body([^>]*)>/i, '<body$1><div id="__ub_card_root">')
          .replace(/<\/body>/i, '</div></body>');
      }
      return wrapped;
    }
    return `<!doctype html><html><head><meta charset="utf-8" />${bridgeBootstrap}${tailGuard}</head><body><div id="__ub_card_root">${safeHtml}</div></body></html>`;
  }, [allowExternalCdn, cardId, html]);

  return (
    <div
      ref={wrapRef}
      className="ub-sandbox-wrap"
      data-testid="sandboxed-html-card"
    >
      <iframe
        ref={iframeRef}
        title={label}
        sandbox="allow-scripts allow-same-origin"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        style={{
          width: '100%',
          maxWidth: '100%',
          minWidth: 0,
          height: `${height}px`,
          border: 'none',
          display: 'block',
          background: 'transparent',
        }}
      />
    </div>
  );
};
