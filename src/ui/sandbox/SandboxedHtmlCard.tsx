import React, { useLayoutEffect, useId, useMemo, useRef, useState } from 'react';
import { useTheme } from '@app/ThemeProvider.js';
import { tokensToCssVariables } from '@core/theme/tokens.js';

interface SandboxedHtmlCardProps {
  html: string;
  label?: string;
  sessionVars: Record<string, string>;
  onSuggestDraft?: (text: string) => void;
  onSetSessionVar?: (key: string, value: string) => void;
}

const MAX_SAFE_CARD_HEIGHT_PX = 16384;
const SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:;";

/**
 * Security boundary:
 * - Uses `sandbox="allow-scripts"` WITHOUT `allow-same-origin`, `allow-top-navigation`,
 *   or `allow-popups`. Card scripts receive an opaque null origin and physically cannot
 *   access main-app localStorage, IndexedDB, Filesystem, Capacitor plugins, or API Keys.
 * - Injects strict CSP blocking all external network egress (fetch/XHR/img/form) and sets
 *   `referrerPolicy="no-referrer"`.
 * - Communicates solely via a strict whitelisted `postMessage` channel (`resize`, `draft`, `setvar`).
 */
export const SandboxedHtmlCard: React.FC<SandboxedHtmlCardProps> = ({
  html,
  label = '交互前端卡片（沙盒隔离）',
  sessionVars,
  onSuggestDraft,
  onSetSessionVar,
}) => {
  const cardId = useId();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(180);
  const { tokens } = useTheme();

  // Snapshot initial theme tokens so switching themes updates CSS variables over
  // MessageChannel instead of tearing down and resetting card interactive state.
  const initialTokensRef = useRef(tokens);
  const latestVars = useRef(sessionVars);
  const latestTokens = useRef(tokens);
  const channel = useRef<MessagePort | null>(null);
  const pendingVarsRef = useRef<Map<string, string>>(new Map());
  const flushTimerRef = useRef<number | null>(null);
  const onSetSessionVarRef = useRef(onSetSessionVar);
  onSetSessionVarRef.current = onSetSessionVar;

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
        }
        const nextH = Number(data.height);
        if (Number.isFinite(nextH) && nextH >= 48) {
          const clamped = Math.min(MAX_SAFE_CARD_HEIGHT_PX, Math.max(48, Math.ceil(nextH)));
          setHeight((prev) => (Math.abs(prev - clamped) >= 1 ? clamped : prev));
        }
      } else if (data.type === 'unbound:draft' && typeof data.text === 'string') {
        onSuggestDraft?.(data.text);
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
    const safeVarsJson = JSON.stringify(JSON.stringify(latestVars.current)).replace(
      /</g,
      '\\u003c',
    );
    const safeCardId = JSON.stringify(cardId);

    const bridgeBootstrap = `
<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}" />
<style>
  :root { ${cssVars} color-scheme: ${initTokens.colorScheme}; }
  html, body {
    margin: 0;
    padding: 0;
    background: transparent;
    color: var(--ub-text-primary);
    font-family: var(--ub-font-ui);
    box-sizing: border-box;
    overflow-x: hidden;
  }
  #__ub_card_root {
    display: flow-root;
    padding: 10px;
    box-sizing: border-box;
    width: 100%;
    height: auto;
  }
</style>
<script>
(function() {
  var CARD_ID = ${safeCardId};
  var VARS = JSON.parse(${safeVarsJson});
  var updates = new MessageChannel();
  updates.port1.onmessage = function(event) {
    var msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'unbound:theme' && msg.cssVars) {
      var rootStyle = document.documentElement.style;
      var entries = Object.entries(msg.cssVars);
      for (var i = 0; i < entries.length; i++) {
        rootStyle.setProperty(entries[i][0], entries[i][1]);
      }
      if (msg.colorScheme) rootStyle.colorScheme = msg.colorScheme;
      return;
    }
    if (msg.type === 'unbound:vars' && msg.vars) {
      VARS = msg.vars;
      return;
    }
    VARS = msg;
  };
  window.parent.postMessage({ type: 'unbound:resize', cardId: CARD_ID }, '*', [updates.port2]);
  var lastPostedH = 0;
  function measureRootHeight() {
    var root = document.getElementById('__ub_card_root');
    if (root) {
      return Math.ceil(root.getBoundingClientRect().height);
    }
    if (!document.body) return 0;
    var maxBottom = 0;
    var kids = document.body.children;
    for (var i = 0; i < kids.length; i++) {
      var rect = kids[i].getBoundingClientRect();
      if (rect.bottom > maxBottom) maxBottom = rect.bottom;
    }
    return Math.ceil(maxBottom || document.body.getBoundingClientRect().height);
  }
  function postHeight() {
    var h = Math.min(${MAX_SAFE_CARD_HEIGHT_PX}, Math.max(48, measureRootHeight()));
    if (h > 0 && Math.abs(h - lastPostedH) >= 1) {
      lastPostedH = h;
      window.parent.postMessage({ type: 'unbound:resize', cardId: CARD_ID, height: h }, '*');
    }
  }
  window.UnboundCardBridge = Object.freeze({
    getVars: function() { return Object.fromEntries(Object.entries(VARS)); },
    getVar: function(k) { return Object.prototype.hasOwnProperty.call(VARS, k) ? VARS[k] : ''; },
    setVar: function(key, value) {
      Object.defineProperty(VARS, String(key), {value:String(value), writable:true, enumerable:true, configurable:true});
      window.parent.postMessage({ type: 'unbound:setvar', cardId: CARD_ID, key: String(key), value: String(value) }, '*');
    },
    suggestAction: function(text) {
      window.parent.postMessage({ type: 'unbound:draft', cardId: CARD_ID, text: String(text) }, '*');
    }
  });
  function bindObserver() {
    postHeight();
    if (typeof ResizeObserver !== 'undefined') {
      var target = document.getElementById('__ub_card_root') || document.body;
      if (target) new ResizeObserver(postHeight).observe(target);
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindObserver, { once: true });
  } else {
    bindObserver();
  }
  window.addEventListener('load', postHeight);
  setTimeout(postHeight, 60);
})();
</script>`;

    if (/<head[^>]*>/i.test(html)) {
      let wrapped = html.replace(/<head[^>]*>/i, (m) => `${m}\n${bridgeBootstrap}`);
      if (/<body[^>]*>/i.test(wrapped) && /<\/body>/i.test(wrapped)) {
        wrapped = wrapped
          .replace(/<body([^>]*)>/i, '<body$1><div id="__ub_card_root">')
          .replace(/<\/body>/i, '</div></body>');
      }
      return wrapped;
    }
    return `<!doctype html><html><head><meta charset="utf-8" />${bridgeBootstrap}</head><body><div id="__ub_card_root">${html}</div></body></html>`;
  }, [cardId, html]);

  return (
    <div className="ub-sandbox-wrap" data-testid="sandboxed-html-card">
      <div className="ub-sandbox-header">
        <span>{label}</span>
        <span className="ub-mono">sandbox=&quot;allow-scripts&quot; · 零宿主权限</span>
      </div>
      <iframe
        ref={iframeRef}
        title={label}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        style={{
          width: '100%',
          height: `${height}px`,
          border: 'none',
          display: 'block',
          background: 'transparent',
        }}
      />
    </div>
  );
};
