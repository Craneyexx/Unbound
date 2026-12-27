/**
 * SillyTavern Browser Extension Host runtime generator.
 *
 * Provides the in-iframe SillyTavern host environment (`#extensions_settings`,
 * `#extensions_settings2`, `#extensionsMenu`, `window.__stGetHostModule(...)`,
 * persistent `extension_settings` & virtual `localStorage`, `SlashCommandParser`,
 * `MacrosParser`, `eventSource`, `oai_settings`, `power_user`, `world_info`,
 * offline asset `fetch` shim, FontAwesome glyph fallbacks, and delegated
 * `.inline-drawer-toggle` handler) so imported SillyTavern extensions render
 * their OWN real native settings UI inside Unbound without exposing native API Keys.
 *
 * Strictly pure TypeScript: zero React, DOM, Three.js, or Capacitor imports.
 */

export const ST_EXTENSION_HOST_DOM_HTML = `
<div id="xb-script-buttons-bar"></div>
<div id="top-settings-holder"></div>
<div id="rm_extensions_block"></div>
<div id="qr--bar"><div class="qr--buttons"></div></div>
<div id="user_avatar_block" hidden><div class="avatar-con selected"><div class="avatar"><img alt="" /></div></div></div>
<div id="chat" hidden></div>
<div id="form_sheld" hidden>
  <div id="leftSendForm"></div>
  <form id="send_form"><textarea id="send_textarea" hidden></textarea><button type="button" id="send_but" hidden></button></form>
  <div id="rightSendForm"></div>
</div>
<button id="options_button" type="button" hidden aria-hidden="true"></button>
<div id="options" hidden></div>
<div id="movingDivs"></div>
<button id="update_oai_preset" type="button" hidden></button>
<button id="extensionsMenuButton" type="button" hidden aria-hidden="true"></button>
<div id="extensions_settings"></div>
<div id="extensions_settings2"></div>
<div id="extensionsMenu"></div>
`.trim();

import type { ThemeTokens } from '@core/theme/tokens.js';

/**
 * Resolves Unbound theme tokens directly into literal hex/rgba SillyTavern
 * `--SmartTheme*` CSS variables (zero `var(--ub-...)` indirection) so extensions
 * such as JS-Slash-Runner that call `getComputedStyle(...).getPropertyValue(...)`
 * compute accurate WCAG contrast text colors for active tabs and buttons.
 */
export function tokensToSmartThemeCssVars(tokens: ThemeTokens): Record<string, string> {
  const isDark = tokens.colorScheme === 'dark';
  return {
    '--mainFontSize': '14px',
    '--SmartThemeBodyColor': tokens.textPrimary,
    '--SmartThemeEmColor': tokens.textSecondary,
    '--SmartThemeQuoteColor': tokens.accentPrimary,
    '--SmartThemeUnderlineColor': tokens.accentPrimary,
    '--SmartThemeQuoteTextColor': tokens.onAccentPrimary,
    '--SmartThemeBorderColor': tokens.borderSubtle,
    '--SmartThemeBlurTintColor': tokens.bgElevated,
    '--SmartThemeChatTintColor': tokens.bgSurface,
    '--SmartThemeBGColor': tokens.bgCanvas,
    '--SmartThemeShadowColor': isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(24, 34, 30, 0.12)',
    '--grey50': tokens.textMuted,
    '--grey5050a': isDark ? 'rgba(214, 211, 203, 0.22)' : 'rgba(90, 82, 72, 0.24)',
    '--black30a': isDark ? 'rgba(0, 0, 0, 0.35)' : 'rgba(24, 34, 30, 0.06)',
    '--white30a': isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.72)',
    '--SmartThemeFontScale': '1',
    '--ub-accent-contrast': tokens.onAccentPrimary,
    '--ub-bg-canvas': tokens.bgCanvas,
    '--ub-bg-surface': tokens.bgSurface,
    '--ub-bg-elevated': tokens.bgElevated,
    '--ub-bg-subtle': tokens.bgSubtle,
    '--ub-text-primary': tokens.textPrimary,
    '--ub-text-secondary': tokens.textSecondary,
    '--ub-text-muted': tokens.textMuted,
    '--ub-border-subtle': tokens.borderSubtle,
  };
}

export interface StExtensionHostBootstrapParams {
  hostId: string;
  extensionSettings: Record<string, unknown>;
  virtualStorage: Record<string, string>;
  bundleAssets: Record<string, string>;
  chatMessages: Array<{
    name: string;
    is_user: boolean;
    is_system?: boolean;
    mes: string;
    send_date?: number;
  }>;
  charName: string;
  userName: string;
  presetName: string;
  activePresetRaw?: Record<string, unknown>;
  allPresetNames?: string[];
  allPresetsRaw?: Array<{ name: string; raw: Record<string, unknown> }>;
  activeCardData?: Record<string, unknown>;
  worldBookNames: string[];
  localVars: Record<string, string>;
  globalVars: Record<string, string>;
  allowExternalNetwork?: boolean;
  colorScheme: 'light' | 'dark';
}

export function buildStExtensionHostBaseCss(): string {
  return `
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: transparent;
  color: var(--SmartThemeBodyColor);
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei UI", sans-serif;
  font-size: 14px;
  line-height: 1.5;
  overflow-x: hidden;
  overflow-y: hidden;
}
#extensions_settings, #extensions_settings2 {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
#extensionsMenu { margin-top: 8px; display: flex; flex-direction: column; gap: 6px; }
#extensionsMenu:empty { display: none; }
#xb-script-buttons-bar { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
#xb-script-buttons-bar:empty { display: none; }
.inline-drawer {
  border: 1px solid var(--SmartThemeBorderColor);
  border-radius: 14px;
  background: var(--SmartThemeBlurTintColor);
  padding: 12px 14px;
  box-shadow: 0 2px 10px rgba(24, 34, 30, 0.04);
}
.inline-drawer-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  user-select: none;
  font-weight: 600;
}
.inline-drawer-content {
  padding-top: 10px;
}
.inline-drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
/* Ensure crisp active contrast inside JS-Slash-Runner & SillyTavern tabs/segmented controls */
#tavern_helper [class*="bg-(--SmartThemeQuoteColor)"],
#tavern_helper [class*="bg-[color-mix"] {
  color: var(--SmartThemeQuoteTextColor, #fcf9f2);
}
#tavern_helper [class*="bg-(--SmartThemeQuoteColor)"] *,
#tavern_helper [class*="bg-[color-mix"] * {
  color: inherit;
}
/* Soften harsh nested 1px borders inside TH Vue boxes for Unbound's archival aesthetic */
#tavern_helper .border-\\(--SmartThemeBorderColor\\) {
  border-color: var(--SmartThemeBorderColor);
}
.menu_button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 32px;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--SmartThemeBorderColor);
  background: var(--ub-bg-subtle, rgba(64,54,42,0.06));
  color: var(--SmartThemeBodyColor);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}
.menu_button:hover { border-color: var(--SmartThemeQuoteColor); }
.menu_button.primary-button {
  background: var(--SmartThemeQuoteColor);
  color: var(--SmartThemeQuoteTextColor, #fcf9f2);
  border-color: transparent;
}
.text_pole, input[type="text"], input[type="number"], input[type="search"], textarea, select {
  background: var(--ub-bg-canvas, #fff);
  color: var(--SmartThemeBodyColor);
  border: 1px solid var(--SmartThemeBorderColor);
  border-radius: 8px;
  padding: 5px 8px;
  font-size: 13px;
  font-family: inherit;
  max-width: 100%;
}
.flex-container { display: flex; gap: 8px; }
.flexFlowColumn { flex-direction: column; }
.flexWrap { flex-wrap: wrap; }
.alignItemsCenter, .alignitemscenter { align-items: center; }
.justifyContentSpaceBetween, .spaceBetween { justify-content: space-between; }
.wide100p { width: 100%; }
.marginTop5 { margin-top: 5px; }
.marginBot5 { margin-bottom: 5px; }
.marginTop10 { margin-top: 10px; }
.marginBot10 { margin-bottom: 10px; }
.opacity50p { opacity: 0.65; }
.checkbox_label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
`.trim();
}

function escapeForScript(json: string): string {
  return json.replace(/<\/script/gi, '<\\/script');
}

export function buildStExtensionHostBootstrapScript(
  params: StExtensionHostBootstrapParams,
): string {
  const payload = escapeForScript(
    JSON.stringify({
      hostId: params.hostId,
      extensionSettings: params.extensionSettings,
      virtualStorage: params.virtualStorage,
      bundleAssets: params.bundleAssets,
      chatMessages: params.chatMessages,
      charName: params.charName,
      userName: params.userName,
      presetName: params.presetName,
      activePresetRaw: params.activePresetRaw ?? null,
      allPresetNames: params.allPresetNames ?? [params.presetName],
      allPresetsRaw: params.allPresetsRaw ?? [],
      activeCardData: params.activeCardData ?? null,
      worldBookNames: params.worldBookNames,
      localVars: params.localVars,
      globalVars: params.globalVars,
      allowExternalNetwork: params.allowExternalNetwork !== false,
      colorScheme: params.colorScheme,
    }),
  );

  return `
(function() {
  var INIT = ${payload};
  var HOST_ID = INIT.hostId;
  var hostPort = null;
  var rpcSeq = 0;
  var rpcPending = Object.create(null);

  // Establish MessageChannel with parent host
  var mc = new MessageChannel();
  hostPort = mc.port1;
  hostPort.onmessage = function(ev) {
    var d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'unbound:rpc-reply' && d.reqId && rpcPending[d.reqId]) {
      var cb = rpcPending[d.reqId];
      delete rpcPending[d.reqId];
      if (d.ok) cb.resolve(d.result);
      else cb.reject(new Error(d.error || 'RPC error'));
    } else if (d.type === 'unbound:theme' && d.cssVars) {
      var root = document.documentElement.style;
      Object.keys(d.cssVars).forEach(function(k) { root.setProperty(k, d.cssVars[k]); });
      if (d.colorScheme) root.setProperty('color-scheme', d.colorScheme);
    } else if (d.type === 'unbound:vars' && d.vars) {
      currentLocalVars = Object.assign({}, d.vars);
      chat_metadata.variables = currentLocalVars;
    } else if (d.type === 'unbound:event' && d.eventName) {
      eventSource.emit(d.eventName, d.payload);
    } else if (d.type === 'unbound:remeasure') {
      if (typeof window.__stRemeasure === 'function') window.__stRemeasure();
    }
  };
  try {
    window.parent.postMessage({
      type: 'unbound:host-ready',
      hostId: HOST_ID,
      innerWidth: Math.round(window.innerWidth || 0),
      innerHeight: Math.round(window.innerHeight || 0)
    }, '*', [mc.port2]);
  } catch (_) {}

  function callRpc(method, args) {
    return new Promise(function(resolve, reject) {
      var reqId = 'st_' + (++rpcSeq);
      rpcPending[reqId] = { resolve: resolve, reject: reject };
      try {
        window.parent.postMessage({
          type: 'unbound:rpc',
          hostId: HOST_ID,
          reqId: reqId,
          method: method,
          args: Array.isArray(args) ? args : []
        }, '*');
      } catch (e) {
        delete rpcPending[reqId];
        reject(e);
      }
      setTimeout(function() {
        if (rpcPending[reqId]) {
          delete rpcPending[reqId];
          resolve(undefined);
        }
      }, 15000);
    });
  }

  function logHost(level, message) {
    try {
      window.parent.postMessage({
        type: 'unbound:rpc',
        hostId: HOST_ID,
        reqId: '',
        method: 'log',
        args: [level, String(message)]
      }, '*');
    } catch (_) {}
  }

  // Persistent virtual localStorage (opaque null-origin safe)
  var vStore = Object.assign(Object.create(null), INIT.virtualStorage || {});
  var vsTimer = null;
  function flushVStore() {
    if (vsTimer !== null) { clearTimeout(vsTimer); vsTimer = null; }
    var snap = {};
    Object.keys(vStore).forEach(function(k) { snap[k] = String(vStore[k]); });
    void callRpc('saveVirtualStorage', [snap]);
  }
  function scheduleVStore() {
    if (vsTimer === null) vsTimer = setTimeout(flushVStore, 120);
  }
  // Anti-accident guard: shadow Capacitor's JS global and isolate IndexedDB
  // so third-party extensions never accidentally collide with host DB or native plugins.
  // NOTE: Do NOT defineProperty on window.androidBridge (native GinJavaBridgeObject
  // on Android WebView 91 where redefining it can trigger CrRendererMain SIGSEGV).
  try {
    Object.defineProperty(window, 'Capacitor', { value: undefined, writable: true, configurable: true });
  } catch (_) {}
  (function installIsolatedIdb() {
    var dbs = Object.create(null);
    function mkReq(run) {
      var req = { result: undefined, error: null, readyState: 'pending', onsuccess: null, onerror: null, onupgradeneeded: null };
      setTimeout(function() { try { run(req); } catch (e) { req.error = e; req.readyState = 'done'; if (req.onerror) req.onerror({ target: req }); } }, 0);
      return req;
    }
    var fakeIdb = {
      databases: function() { return Promise.resolve(Object.keys(dbs).map(function(n) { return { name: n, version: 1 }; })); },
      open: function(name) {
        var key = String(name || 'ext_default');
        var isNew = !dbs[key];
        if (isNew) dbs[key] = Object.create(null);
        var stores = dbs[key];
        return mkReq(function(r) {
          var db = {
            name: key,
            version: 1,
            objectStoreNames: { contains: function(s) { return Object.prototype.hasOwnProperty.call(stores, s); } },
            createObjectStore: function(s) { if (!stores[s]) stores[s] = Object.create(null); return {}; },
            transaction: function(names) {
              var list = Array.isArray(names) ? names : [names];
              list.forEach(function(s) { if (!stores[s]) stores[s] = Object.create(null); });
              return {
                oncomplete: null,
                onerror: null,
                objectStore: function(s) {
                  var map = stores[s] || (stores[s] = Object.create(null));
                  return {
                    get: function(k) { return mkReq(function(rq) { rq.result = map[String(k)]; rq.readyState = 'done'; if (rq.onsuccess) rq.onsuccess({ target: rq }); }); },
                    put: function(v, k) { return mkReq(function(rq) { var id = k !== undefined ? String(k) : String((v && (v.id || v.key)) || Date.now()); map[id] = v; rq.result = id; rq.readyState = 'done'; if (rq.onsuccess) rq.onsuccess({ target: rq }); }); },
                    add: function(v, k) { return mkReq(function(rq) { var id = k !== undefined ? String(k) : String((v && (v.id || v.key)) || Date.now()); map[id] = v; rq.result = id; rq.readyState = 'done'; if (rq.onsuccess) rq.onsuccess({ target: rq }); }); },
                    delete: function(k) { return mkReq(function(rq) { delete map[String(k)]; rq.readyState = 'done'; if (rq.onsuccess) rq.onsuccess({ target: rq }); }); },
                    clear: function() { return mkReq(function(rq) { Object.keys(map).forEach(function(kk) { delete map[kk]; }); rq.readyState = 'done'; if (rq.onsuccess) rq.onsuccess({ target: rq }); }); },
                    getAll: function() { return mkReq(function(rq) { rq.result = Object.keys(map).map(function(kk) { return map[kk]; }); rq.readyState = 'done'; if (rq.onsuccess) rq.onsuccess({ target: rq }); }); },
                  };
                }
              };
            },
            close: function() {}
          };
          r.result = db;
          if (isNew && r.onupgradeneeded) r.onupgradeneeded({ target: r });
          r.readyState = 'done';
          if (r.onsuccess) r.onsuccess({ target: r });
        });
      },
      deleteDatabase: function(name) {
        return mkReq(function(r) { delete dbs[String(name || 'ext_default')]; r.readyState = 'done'; if (r.onsuccess) r.onsuccess({ target: r }); });
      }
    };
    try { Object.defineProperty(window, 'indexedDB', { value: fakeIdb, configurable: true }); } catch (_) {}
  })();

  var virtualLocalStorage = {
    getItem: function(k) { k = String(k); return Object.prototype.hasOwnProperty.call(vStore, k) ? vStore[k] : null; },
    setItem: function(k, v) { vStore[String(k)] = String(v); scheduleVStore(); },
    removeItem: function(k) { delete vStore[String(k)]; scheduleVStore(); },
    clear: function() { Object.keys(vStore).forEach(function(k) { delete vStore[k]; }); scheduleVStore(); },
    key: function(i) { var ks = Object.keys(vStore); return i >= 0 && i < ks.length ? ks[i] : null; },
    get length() { return Object.keys(vStore).length; }
  };
  try {
    Object.defineProperty(window, 'localStorage', { configurable: true, enumerable: true, get: function() { return virtualLocalStorage; } });
  } catch (_) {}
  try {
    Object.defineProperty(window, 'sessionStorage', { configurable: true, enumerable: true, get: function() { return virtualLocalStorage; } });
  } catch (_) {}

  // Offline fetch shim: resolve extension bundle assets (manifest.json, i18n JSON, etc.)
  // without violating connect-src 'none'.
  var bundleAssets = INIT.bundleAssets || {};
  function makeJsonResponse(obj, status) {
    return new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
  window.fetch = function(input, init) {
    var url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    var pathOnly = String(url).split('?')[0].split('#')[0];
    var keys = Object.keys(bundleAssets);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (pathOnly === k || pathOnly.endsWith('/' + k) || pathOnly.endsWith(k)) {
        var content = bundleAssets[k];
        var ct = k.endsWith('.json') ? 'application/json; charset=utf-8'
          : k.endsWith('.css') ? 'text/css; charset=utf-8'
          : 'text/plain; charset=utf-8';
        return Promise.resolve(new Response(content, { status: 200, headers: { 'Content-Type': ct } }));
      }
    }
    if (pathOnly === '/version' || pathOnly.endsWith('/version')) {
      return Promise.resolve(makeJsonResponse({ pkgVersion: '1.13.5', gitBranch: 'release', gitRevision: 'unbound', isLatest: true }));
    }
    if (pathOnly.indexOf('/api/extensions/version') !== -1) {
      return Promise.resolve(makeJsonResponse({ version: '4.13.2', isLatest: true }));
    }
    if (pathOnly.indexOf('/api/') !== -1) {
      return Promise.resolve(makeJsonResponse({ ok: true, results: [] }));
    }
    if (/^https?:\\/\\//i.test(String(url))) {
      if (!INIT.allowExternalNetwork) {
        return Promise.reject(new TypeError('External network disabled by user setting'));
      }
      var method = (init && init.method) || (input && input.method) || 'GET';
      var headersObj = {};
      try {
        var rawH = (init && init.headers) || (input && input.headers);
        if (rawH) {
          var h = new Headers(rawH);
          h.forEach(function(v, k) { headersObj[k] = v; });
        }
      } catch (_) {}
      var bodyText = undefined;
      if (init && typeof init.body === 'string') bodyText = init.body;
      return callRpc('proxyFetch', [{ url: String(url), method: String(method), headers: headersObj, body: bodyText }])
        .then(function(res) {
          if (!res || typeof res !== 'object') {
            return Promise.reject(new TypeError('Proxy fetch unavailable'));
          }
          var status = Number(res.status) || 200;
          var rHeaders = res.headers && typeof res.headers === 'object' ? res.headers : {};
          return new Response(res.body == null ? '' : String(res.body), {
            status: status,
            headers: rHeaders
          });
        });
    }
    return Promise.resolve(makeJsonResponse({}, 200));
  };

  // EventEmitter compatible with SillyTavern eventSource
  function createEmitter() {
    var listeners = Object.create(null);
    function list(ev) {
      if (!listeners[ev]) listeners[ev] = [];
      return listeners[ev];
    }
    return {
      on: function(ev, fn) { if (typeof fn === 'function') list(ev).push(fn); return this; },
      once: function(ev, fn) {
        if (typeof fn !== 'function') return this;
        var self = this;
        function wrap() { self.off(ev, wrap); return fn.apply(this, arguments); }
        return this.on(ev, wrap);
      },
      off: function(ev, fn) {
        if (!listeners[ev]) return this;
        listeners[ev] = listeners[ev].filter(function(f) { return f !== fn; });
        return this;
      },
      removeListener: function(ev, fn) { return this.off(ev, fn); },
      removeAllListeners: function(ev) { if (ev) delete listeners[ev]; else listeners = Object.create(null); return this; },
      makeFirst: function(ev, fn) { if (typeof fn === 'function') list(ev).unshift(fn); return this; },
      makeLast: function(ev, fn) { return this.on(ev, fn); },
      emit: function(ev) {
        var args = Array.prototype.slice.call(arguments, 1);
        var arr = (listeners[ev] || []).slice();
        var results = [];
        for (var i = 0; i < arr.length; i++) {
          try { results.push(arr[i].apply(null, args)); } catch (err) { logHost('warn', 'event ' + ev + ': ' + (err && err.message || err)); }
        }
        return Promise.all(results);
      },
      emitAndWait: function(ev) { return this.emit.apply(this, arguments); }
    };
  }

  var eventSource = createEmitter();
  var event_types = {
    APP_INITIALIZED: 'app_initialized',
    APP_READY: 'app_ready',
    SETTINGS_LOADED: 'settings_loaded',
    SETTINGS_UPDATED: 'settings_updated',
    EXTENSION_SETTINGS_LOADED: 'extension_settings_loaded',
    CHAT_CHANGED: 'chat_changed',
    MESSAGE_SENT: 'message_sent',
    MESSAGE_RECEIVED: 'message_received',
    USER_MESSAGE_RENDERED: 'user_message_rendered',
    CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
    MESSAGE_EDITED: 'message_edited',
    MESSAGE_UPDATED: 'message_updated',
    MESSAGE_DELETED: 'message_deleted',
    MESSAGE_SWIPED: 'message_swiped',
    GENERATION_STARTED: 'generation_started',
    GENERATION_ENDED: 'generation_ended',
    GENERATION_STOPPED: 'generation_stopped',
    GENERATION_AFTER_COMMANDS: 'generation_after_commands',
    GENERATE_AFTER_COMBINE_PROMPTS: 'generate_before_combine_prompts',
    GENERATE_AFTER_DATA: 'generate_after_data',
    CHAT_COMPLETION_PROMPT_READY: 'chat_completion_prompt_ready',
    CHAT_COMPLETION_SETTINGS_READY: 'chat_completion_settings_ready',
    OAI_PRESET_CHANGED_AFTER: 'oai_preset_changed_after',
    PRESET_CHANGED: 'preset_changed',
    WORLDINFO_UPDATED: 'worldinfo_updated',
    WORLDINFO_SETTINGS_UPDATED: 'worldinfo_settings_updated',
    WORLD_INFO_ACTIVATED: 'world_info_activated',
    STREAM_TOKEN_RECEIVED: 'stream_token_received',
    CHARACTER_EDITED: 'character_edited',
    CHARACTER_DELETED: 'character_deleted',
    GROUP_UPDATED: 'group_updated'
  };

  // Persistent extension_settings
  var extension_settings = Object.assign({}, INIT.extensionSettings || {});
  var saveSettingsTimer = null;
  function cloneSafe(obj) {
    try { return JSON.parse(JSON.stringify(obj)); } catch (_) { return {}; }
  }
  function saveSettings() {
    return callRpc('saveExtensionSettings', [cloneSafe(extension_settings)]);
  }
  function saveSettingsDebounced() {
    if (saveSettingsTimer !== null) clearTimeout(saveSettingsTimer);
    saveSettingsTimer = setTimeout(function() {
      saveSettingsTimer = null;
      void saveSettings();
    }, 180);
  }

  // Shared SillyTavern state
  var currentLocalVars = Object.assign({}, INIT.localVars || {});
  var currentGlobalVars = Object.assign({}, INIT.globalVars || {});
  var chat = (INIT.chatMessages || []).map(function(m) { return Object.assign({}, m); });
  var characters = [Object.assign({ name: INIT.charName || '角色', avatar: 'default.png', data: {} }, INIT.activeCardData || {})];
  var chat_metadata = { variables: currentLocalVars };
  var extension_prompts = {};
  var extension_prompt_types = { NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 };
  var extension_prompt_roles = { SYSTEM: 0, USER: 1, ASSISTANT: 2 };
  var power_user = {
    personas: {},
    persona_descriptions: {},
    default_persona: null,
    auto_swipe: false,
    fast_ui_mode: false,
    prefer_character_prompt: true,
    prefer_character_jailbreak: true,
    regex: []
  };
  var oai_settings = Object.assign({
    preset_settings_openai: INIT.presetName || 'default',
    chat_completion_source: 'openai',
    openai_model: 'gpt-4o',
    prompts: [],
    prompt_order: [],
    temp_openai: 0.7,
    top_p_openai: 1,
    openai_max_context: 128000,
    openai_max_tokens: 4096,
    stream_openai: true,
    extensions: {}
  }, INIT.activePresetRaw ? cloneSafe(INIT.activePresetRaw) : {});
  oai_settings.preset_settings_openai = INIT.presetName || 'default';
  if (!oai_settings.extensions || typeof oai_settings.extensions !== 'object') {
    oai_settings.extensions = {};
  }
  var allPresetNames = Array.isArray(INIT.allPresetNames) && INIT.allPresetNames.length > 0
    ? INIT.allPresetNames.slice()
    : [INIT.presetName || 'default'];
  var world_names = (INIT.worldBookNames || []).slice();
  var world_info = {};
  var selected_world_info = world_names.slice();
  var registeredMacros = Object.create(null);

  var MacrosParser = {
    registerMacro: function(name, handler) { registeredMacros[String(name)] = handler; },
    unregisterMacro: function(name) { delete registeredMacros[String(name)]; },
    parseMacros: function(text) { return String(text == null ? '' : text); },
    sanitizeMacroValue: function(v) { return String(v == null ? '' : v); }
  };

  var MacroRegistry = {
    registerMacro: MacrosParser.registerMacro,
    unregisterMacro: MacrosParser.unregisterMacro,
    getMacro: function(k) { return registeredMacros[k] || null; },
    listMacros: function() { return Object.keys(registeredMacros); }
  };

  function SlashCommand(props) { Object.assign(this, props || {}); }
  SlashCommand.fromProps = function(props) { return new SlashCommand(props); };
  function SlashCommandArgument(props) { Object.assign(this, props || {}); }
  SlashCommandArgument.fromProps = function(props) { return new SlashCommandArgument(props); };
  function SlashCommandNamedArgument(props) { Object.assign(this, props || {}); }
  SlashCommandNamedArgument.fromProps = function(props) { return new SlashCommandNamedArgument(props); };
  function SlashCommandEnumValue(value, description, type, enumIcon) {
    this.value = value; this.description = description; this.type = type; this.enumIcon = enumIcon;
  }
  var SlashCommandParser = {
    commands: Object.create(null),
    addCommandObject: function(cmd) {
      if (cmd && cmd.name) this.commands[cmd.name] = cmd;
      if (cmd && Array.isArray(cmd.aliases)) {
        for (var i = 0; i < cmd.aliases.length; i++) {
          this.commands[cmd.aliases[i]] = cmd;
        }
      }
    },
    helpString: function() { return ''; }
  };

  function Prompt(props) { Object.assign(this, props || {}); }
  function PromptCollection() { this.collection = []; }
  PromptCollection.prototype.get = function(id) {
    return this.collection.find(function(p) { return p && p.identifier === id; });
  };
  PromptCollection.prototype.add = function(p) { this.collection.push(p); };
  var promptManager = {
    serviceSettings: oai_settings,
    activeCharacter: characters[0],
    getPromptCollection: function() { return new PromptCollection(); },
    getPromptById: function() { return null; },
    getPromptOrderEntry: function() { return null; },
    isPromptDisabledForActiveCharacter: function() { return false; },
    saveServiceSettings: saveSettingsDebounced,
    render: function() {}
  };

  function createToast(level) {
    return function(message) {
      var text = message == null ? '' : String(message);
      if (text) void callRpc('toast', [level, text]);
    };
  }
  window.toastr = {
    info: createToast('info'),
    success: createToast('success'),
    warning: createToast('warning'),
    error: createToast('error'),
    clear: function() {},
    remove: function() {}
  };

  // Safe SillyTavern browser library globals (highlight.js / Popper / Sortable / showdown)
  // so extensions that expect ST's bundled global libraries mount cleanly offline.
  window.hljs = window.hljs || {
    highlightElement: function() {},
    highlightBlock: function() {},
    highlightAll: function() {},
    highlight: function(code) { return { value: String(code == null ? '' : code), language: 'plaintext' }; },
    highlightAuto: function(code) { return { value: String(code == null ? '' : code), language: 'plaintext' }; },
    registerLanguage: function() {},
    getLanguage: function() { return null; },
    listLanguages: function() { return []; },
    configure: function() {},
    safeMode: function() {}
  };
  window.Popper = window.Popper || {
    createPopper: function() {
      return { update: function() {}, forceUpdate: function() {}, setOptions: function() {}, destroy: function() {}, state: {} };
    }
  };
  function SortableStub() { this.destroy = function() {}; this.option = function() {}; this.toArray = function() { return []; }; }
  SortableStub.create = function() { return new SortableStub(); };
  SortableStub.get = function() { return null; };
  window.Sortable = window.Sortable || SortableStub;
  window.showdown = window.showdown || {
    Converter: function() { this.makeHtml = function(t) { return String(t == null ? '' : t); }; }
  };

  function getContext() {
    return {
      chat: chat,
      characters: characters,
      characterId: 0,
      groupId: null,
      groups: [],
      name1: INIT.userName || '你',
      name2: INIT.charName || '角色',
      chatId: 'unbound_active',
      chatMetadata: chat_metadata,
      chat_metadata: chat_metadata,
      extensionSettings: extension_settings,
      extension_settings: extension_settings,
      extensionPrompts: extension_prompts,
      extension_prompts: extension_prompts,
      eventSource: eventSource,
      eventTypes: event_types,
      event_types: event_types,
      powerUserSettings: power_user,
      power_user: power_user,
      chatCompletionSettings: oai_settings,
      oai_settings: oai_settings,
      mainApi: 'openai',
      onlineStatus: 'online',
      maxContext: 128000,
      saveSettings: saveSettings,
      saveSettingsDebounced: saveSettingsDebounced,
      saveMetadata: function() { return callRpc('saveExtensionSettings', [cloneSafe(extension_settings)]); },
      saveMetadataDebounced: saveSettingsDebounced,
      saveChat: function() { return Promise.resolve(); },
      saveChatConditional: function() { return Promise.resolve(); },
      executeSlashCommands: function(cmd) { return callRpc('triggerSlash', [String(cmd || '')]); },
      executeSlashCommandsWithOptions: function(cmd) {
        return callRpc('triggerSlash', [String(cmd || '')]).then(function(pipe) {
          return { pipe: pipe == null ? '' : String(pipe), isError: false, isAborted: false };
        });
      },
      registerMacro: MacrosParser.registerMacro,
      unregisterMacro: MacrosParser.unregisterMacro,
      SlashCommandParser: SlashCommandParser,
      SlashCommand: SlashCommand,
      SlashCommandArgument: SlashCommandArgument,
      SlashCommandNamedArgument: SlashCommandNamedArgument,
      SlashCommandEnumValue: SlashCommandEnumValue,
      ARGUMENT_TYPE: { STRING: 'string', NUMBER: 'number', BOOLEAN: 'boolean', LIST: 'list', DICTIONARY: 'dictionary', SUBCOMMAND: 'subcommand', RANGE: 'range', VARIABLE_NAME: 'variable_name', CLOSURE: 'closure' },
      POPUP_TYPE: { TEXT: 1, CONFIRM: 2, INPUT: 3, DISPLAY: 4, CROP: 5 },
      callGenericPopup: function(content, type) {
        if (type === 2) return Promise.resolve(1);
        return Promise.resolve('');
      },
      getPresetManager: function() {
        var rawCatalog = Array.isArray(INIT.allPresetsRaw) ? INIT.allPresetsRaw : [];
        var catalogByName = Object.create(null);
        for (var ci = 0; ci < rawCatalog.length; ci++) {
          var row = rawCatalog[ci];
          if (row && typeof row.name === 'string' && row.name) {
            catalogByName[row.name] = row.raw && typeof row.raw === 'object' ? row.raw : {};
          }
        }
        var currentName = INIT.presetName || '';
        if (currentName && !catalogByName[currentName]) {
          catalogByName[currentName] = oai_settings;
        }
        return {
          getSelectedPreset: function() { return currentName; },
          getSelectedPresetName: function() { return currentName; },
          getCurrentPresetName: function() { return currentName; },
          getAllPresets: function() { return allPresetNames.slice(); },
          getPresetList: function() {
            var presets = [];
            var preset_names = {};
            for (var pi = 0; pi < allPresetNames.length; pi++) {
              var pName = allPresetNames[pi];
              preset_names[pName] = pi;
              presets.push(pName === currentName ? oai_settings : (catalogByName[pName] || { name: pName }));
            }
            if (currentName && !Object.prototype.hasOwnProperty.call(preset_names, currentName)) {
              preset_names[currentName] = presets.length;
              presets.push(oai_settings);
            }
            return { presets: presets, preset_names: preset_names, settings: oai_settings };
          },
          getCompletionPresetByName: function(name) {
            var target = name == null || name === '' ? currentName : String(name);
            if (target === currentName) return oai_settings;
            return catalogByName[target] || undefined;
          },
          getPresetSettings: function(name) {
            var target = name == null || name === '' ? currentName : String(name);
            if (target === currentName) return oai_settings;
            return catalogByName[target] || undefined;
          },
          savePreset: function(name, data) {
            return callRpc('savePreset', [String(name || currentName || ''), cloneSafe(data || oai_settings)]);
          },
          selectPreset: function() { return Promise.resolve(); }
        };
      },
      loadWorldInfo: function(name) {
        return callRpc('loadWorldInfo', [String(name || '')]).then(function(res) {
          return res && typeof res === 'object' ? res : { entries: {} };
        });
      },
      saveWorldInfo: function(name, data) {
        return callRpc('saveWorldInfo', [String(name || ''), cloneSafe(data || { entries: {} })]);
      },
      getCurrentChatId: function() { return 'unbound_active'; },
      messageFormatting: function(text) { return String(text == null ? '' : text); },
      substituteParams: function(text) { return String(text == null ? '' : text); },
      substituteParamsExtended: function(text) { return String(text == null ? '' : text); },
      getRequestHeaders: function() { return { 'Content-Type': 'application/json' }; },
      getTokenCountAsync: function(text) { return Promise.resolve(Math.ceil(String(text || '').length / 2)); },
      uuidv4: function() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
          var r = Math.random() * 16 | 0;
          var v = c === 'x' ? r : (r & 0x3 | 0x8);
          return v.toString(16);
        });
      },
      variables: {
        local: {
          get: function(k) { return currentLocalVars[k]; },
          set: function(k, v) { currentLocalVars[k] = String(v); void callRpc('setVariable', [k, String(v), 'chat']); }
        },
        global: {
          get: function(k) { return currentGlobalVars[k]; },
          set: function(k, v) { currentGlobalVars[k] = String(v); void callRpc('setVariable', [k, String(v), 'global']); }
        }
      }
    };
  }

  window.SillyTavern = { getContext: getContext };
  window.oai_settings = oai_settings;
  window.power_user = power_user;
  window.extension_settings = extension_settings;
  window.chat_metadata = chat_metadata;

  var noop = function() {};
  var noopAsync = function() { return Promise.resolve(); };
  function makeSafeModule(raw) {
    return new Proxy(raw, {
      get: function(target, prop) {
        if (prop in target) return target[prop];
        if (prop === '__esModule' || prop === 'default' || prop === 'then' || typeof prop === 'symbol') {
          return undefined;
        }
        return noop;
      }
    });
  }

  var MODULES = {
    'script.js': {
      Generate: noopAsync,
      MAX_INJECTION_DEPTH: 999,
      activateSendButtons: noop,
      addOneMessage: noop,
      baseChatReplace: function(s) { return String(s || ''); },
      characters: characters,
      chat: chat,
      chat_metadata: chat_metadata,
      cleanUpMessage: function(s) { return String(s || ''); },
      clearChat: noopAsync,
      countOccurrences: function(s, sub) { return sub ? String(s || '').split(sub).length - 1 : 0; },
      deactivateSendButtons: noop,
      default_avatar: '',
      default_user_avatar: '',
      deleteCharacter: noopAsync,
      eventSource: eventSource,
      event_types: event_types,
      extension_prompt_roles: extension_prompt_roles,
      extension_prompt_types: extension_prompt_types,
      extension_prompts: extension_prompts,
      getBiasStrings: function() { return { value: '', label: '' }; },
      getCharacterCardFields: function() { return characters[0]; },
      getCharacters: function() { return Promise.resolve(characters); },
      getCurrentChatId: function() { return 'unbound_active'; },
      getExtensionPromptRoleByName: function() { return 0; },
      getMaxContextSize: function() { return 128000; },
      getOneCharacter: function() { return Promise.resolve(characters[0]); },
      getPastCharacterChats: function() { return Promise.resolve([]); },
      getRequestHeaders: function() { return { 'Content-Type': 'application/json' }; },
      getThumbnailUrl: function() { return ''; },
      isOdd: function(n) { return (n % 2) !== 0; },
      is_send_press: false,
      main_api: 'openai',
      messageFormatting: function(t) { return String(t == null ? '' : t); },
      name1: INIT.userName || '你',
      name2: INIT.charName || '角色',
      online_status: 'online',
      parseMesExamples: function() { return []; },
      printCharacters: noopAsync,
      printMessages: noopAsync,
      reloadCurrentChat: noopAsync,
      reloadMarkdownProcessor: noop,
      saveCharacterDebounced: noop,
      saveChatConditional: noopAsync,
      saveMetadata: saveSettings,
      saveSettings: saveSettings,
      saveSettingsDebounced: saveSettingsDebounced,
      scrollChatToBottom: noop,
      selectCharacterById: noopAsync,
      setExtensionPrompt: function(k, v) { extension_prompts[k] = v; },
      setGenerationProgress: noop,
      setUserName: noop,
      showSwipeButtons: noop,
      stopGeneration: noop,
      substituteParams: function(t) { return String(t == null ? '' : t); },
      substituteParamsExtended: function(t) { return String(t == null ? '' : t); },
      system_avatar: '',
      system_message_types: { GENERIC: 'generic', COMMENT: 'comment' },
      this_chid: 0,
      unshallowCharacter: noopAsync,
      user_avatar: ''
    },
    'scripts/utils.js': {
      Stopwatch: function() { this.start = Date.now(); this.tick = function() { return Date.now() - this.start; }; },
      delay: function(ms) { return new Promise(function(r) { setTimeout(r, ms || 0); }); },
      download: noop,
      ensureImageFormatSupported: function(x) { return Promise.resolve(x); },
      getBase64Async: function() { return Promise.resolve(''); },
      getCharaFilename: function() { return 'default'; },
      getImageSizeFromDataURL: function() { return Promise.resolve({ width: 0, height: 0 }); },
      getSanitizedFilename: function(s) { return String(s || '').replace(/[^\\w.-]/g, '_'); },
      getStringHash: function(s) {
        var str = String(s || ''), h = 0;
        for (var i = 0; i < str.length; i++) { h = ((h << 5) - h) + str.charCodeAt(i); h |= 0; }
        return h;
      },
      isDataURL: function(s) { return /^data:/i.test(String(s || '')); },
      showFontAwesomePicker: function() { return Promise.resolve(''); },
      uuidv4: function() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
          var r = Math.random() * 16 | 0;
          var v = c === 'x' ? r : (r & 0x3 | 0x8);
          return v.toString(16);
        });
      }
    },
    'scripts/i18n.js': {
      getCurrentLocale: function() { return 'zh-cn'; },
      t: function(s) {
        if (Array.isArray(s) && s.length > 0) {
          var out = '';
          for (var i = 0; i < s.length; i++) {
            out += String(s[i] == null ? '' : s[i]);
            if (i + 1 < arguments.length) {
              out += String(arguments[i + 1] == null ? '' : arguments[i + 1]);
            }
          }
          return out;
        }
        return String(s == null ? '' : s);
      }
    },
    'scripts/world-info.js': {
      DEFAULT_DEPTH: 4,
      DEFAULT_WEIGHT: 100,
      METADATA_KEY: 'world_info',
      convertCharacterBook: function() { return { entries: {} }; },
      createNewWorldInfo: noopAsync,
      deleteWorldInfo: noopAsync,
      getWorldInfoPrompt: function() { return Promise.resolve({ worldInfoString: '', worldInfoBefore: '', worldInfoAfter: '', worldInfoDepth: [], anBefore: [], anAfter: [] }); },
      getWorldInfoSettings: function() { return {}; },
      loadWorldInfo: function() { return Promise.resolve({ entries: {} }); },
      newWorldInfoEntryTemplate: function() { return { uid: 0, key: [], content: '', comment: '' }; },
      parseRegexFromString: function(s) { try { return new RegExp(s); } catch (_) { return null; } },
      saveWorldInfo: noopAsync,
      selected_world_info: selected_world_info,
      setWorldInfoButtonClass: noop,
      wi_anchor_position: { before: 0, after: 1 },
      world_info: world_info,
      world_info_include_names: true,
      world_info_logic: { AND_ANY: 0, NOT_ALL: 1, NOT_ANY: 2, AND_ALL: 3 },
      world_info_position: { before: 0, after: 1, ANTop: 2, ANBottom: 3, atDepth: 4, EMTop: 5, EMBottom: 6 },
      world_names: world_names
    },
    'scripts/extensions/regex/engine.js': {
      getRegexedString: function(s) { return String(s == null ? '' : s); },
      regex_placement: { MD_DISPLAY: 0, USER_INPUT: 1, AI_OUTPUT: 2, SLASH_COMMAND: 3, WORLD_INFO: 5, REASONING: 6 }
    },
    'scripts/preset-manager.js': {
      getPresetManager: function() { return getContext().getPresetManager(); }
    },
    'scripts/extensions.js': {
      extensionTypes: { SYSTEM: 'system', GLOBAL: 'global', LOCAL: 'local' },
      extension_settings: extension_settings,
      getContext: getContext,
      saveMetadataDebounced: saveSettingsDebounced
    },
    'scripts/openai.js': {
      ChatCompletion: function() {},
      Message: function(r, c) { this.role = r; this.content = c; },
      MessageCollection: function() { this.collection = []; },
      getChatCompletionModel: function() { return oai_settings.openai_model; },
      getStreamingReply: function() { return ''; },
      isImageInliningSupported: function() { return false; },
      oai_settings: oai_settings,
      prepareOpenAIMessages: function() { return Promise.resolve([]); },
      promptManager: promptManager,
      proxies: [],
      sendOpenAIRequest: noopAsync,
      setOpenAIMessageExamples: noop,
      setOpenAIMessages: noop,
      setupChatCompletionPromptManager: function() { return promptManager; },
      tryParseStreamingError: function() { return null; }
    },
    'scripts/group-chats.js': { is_group_generating: false },
    'scripts/power-user.js': {
      flushEphemeralStoppingStrings: noop,
      persona_description_positions: { IN_PROMPT: 0, TOP_AN: 2, BOTTOM_AN: 3, AT_DEPTH: 4, NONE: 9 },
      power_user: power_user
    },
    'scripts/macros.js': {
      MacrosParser: MacrosParser,
      getLastMessageId: function() { return Math.max(0, chat.length - 1); }
    },
    'scripts/macros/engine/MacroRegistry.js': { MacroRegistry: MacroRegistry },
    'scripts/RossAscends-mods.js': {
      favsToHotswap: noop,
      isMobile: function() { return window.innerWidth <= 768; }
    },
    'scripts/user.js': { isAdmin: function() { return true; } },
    'scripts/authors-note.js': {
      NOTE_MODULE_NAME: 'memory',
      metadata_keys: { prompt: 'prompt', interval: 'interval', depth: 'depth', position: 'position', role: 'role' },
      shouldWIAddPrompt: function() { return false; }
    },
    'scripts/PromptManager.js': { Prompt: Prompt, PromptCollection: PromptCollection },
    'scripts/reasoning.js': {
      extractReasoningFromData: function() { return ''; }
    },
    'scripts/sse-stream.js': {
      getEventSourceStream: function() { return new TransformStream(); }
    },
    'scripts/personas.js': {
      getUserAvatar: function() { return ''; },
      getUserAvatars: function() { return Promise.resolve([]); },
      setUserAvatar: noopAsync,
      user_avatar: ''
    },
    'scripts/slash-commands.js': {
      executeSlashCommandsWithOptions: getContext().executeSlashCommandsWithOptions
    },
    'scripts/slash-commands/SlashCommand.js': { SlashCommand: SlashCommand },
    'scripts/slash-commands/SlashCommandArgument.js': {
      ARGUMENT_TYPE: getContext().ARGUMENT_TYPE,
      SlashCommandArgument: SlashCommandArgument,
      SlashCommandNamedArgument: SlashCommandNamedArgument
    },
    'scripts/slash-commands/SlashCommandCommonEnumsProvider.js': {
      commonEnumProviders: new Proxy({}, {
        get: function() {
          return function() {
            return function() { return []; };
          };
        }
      }),
      enumIcons: {}
    },
    'scripts/slash-commands/SlashCommandEnumValue.js': {
      SlashCommandEnumValue: SlashCommandEnumValue,
      enumTypes: { enum: 'enum', variable: 'variable', command: 'command', name: 'name', number: 'number', boolean: 'boolean', getat: 'getat' }
    },
    'scripts/slash-commands/SlashCommandParser.js': { SlashCommandParser: SlashCommandParser },
    'scripts/popup.js': {
      POPUP_TYPE: getContext().POPUP_TYPE,
      callGenericPopup: getContext().callGenericPopup
    },
    'scripts/tokenizers.js': {
      getTokenCountAsync: getContext().getTokenCountAsync
    },
    'scripts/templates.js': {
      renderTemplateAsync: function() { return Promise.resolve(''); }
    },
    'lib/eventemitter.js': {
      EventEmitter: function() { return createEmitter(); },
      default: function() { return createEmitter(); }
    }
  };

  window.__stGetHostModule = function(canon) {
    var mod = MODULES[canon];
    if (!mod) {
      logHost('warn', '未映射宿主模块: ' + canon);
      return makeSafeModule({});
    }
    return makeSafeModule(mod);
  };

  window.__stGetOptionalModule = function(spec) {
    logHost('info', '可选子模块未随包加载（使用安全降级）: ' + spec);
    return makeSafeModule({
      Mode: { tree: 'tree', text: 'text', table: 'table' },
      ValidationSeverity: { error: 'error', warning: 'warning' },
      createJSONEditor: function() { return { destroy: noop, get: function() { return {}; }, set: noop }; }
    });
  };

  // Wire SillyTavern inline-drawer toggle & seamless auto-height observer
  window.__stInitUiHandlers = function() {
    if (window.jQuery) {
      window.jQuery(document).on('click', '.inline-drawer-toggle', function() {
        var $content = window.jQuery(this).siblings('.inline-drawer-content');
        var $icon = window.jQuery(this).find('.inline-drawer-icon');
        if ($content.is(':visible')) {
          $content.hide();
          $icon.removeClass('up fa-circle-chevron-up').addClass('down fa-circle-chevron-down');
        } else {
          $content.show();
          $icon.removeClass('down fa-circle-chevron-down').addClass('up fa-circle-chevron-up');
        }
        reportHeight();
      });
    }
    var lastH = 0;
    var lastW = 0;
    var rafId = 0;
    function measureHeight() {
      var el = document.getElementById('extensions_settings');
      var menu = document.getElementById('extensionsMenu');
      var h = Math.ceil(Math.max(
        el ? el.getBoundingClientRect().height + el.offsetTop : 0,
        menu ? menu.getBoundingClientRect().height + menu.offsetTop : 0,
        document.body ? document.body.scrollHeight : 0
      ));
      var iw = Math.round(window.innerWidth || 0);
      if ((h > 40 && Math.abs(h - lastH) >= 2) || Math.abs(iw - lastW) >= 2) {
        lastH = h;
        lastW = iw;
        try {
          window.parent.postMessage({
            type: 'unbound:host-height',
            hostId: HOST_ID,
            height: h + 8,
            innerWidth: iw,
            innerHeight: Math.round(window.innerHeight || 0)
          }, '*');
        } catch (_) {}
      }
    }
    function reportHeight() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(function() {
        rafId = 0;
        measureHeight();
      });
    }
    window.__stRemeasure = function() {
      lastH = 0;
      lastW = 0;
      reportHeight();
    };
    window.addEventListener('resize', reportHeight);
    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(reportHeight);
      if (document.body) ro.observe(document.body);
      var extEl = document.getElementById('extensions_settings');
      if (extEl) ro.observe(extEl);
    }
    if (typeof MutationObserver !== 'undefined' && document.body) {
      var mo = new MutationObserver(reportHeight);
      mo.observe(document.body, { childList: true, subtree: true, attributes: true });
    }
    setTimeout(measureHeight, 60);
    setTimeout(measureHeight, 320);
  };

  window.addEventListener('error', function(ev) {
    logHost('error', (ev && ev.message) || 'Extension runtime error');
  });
  window.addEventListener('unhandledrejection', function(ev) {
    var reason = ev && ev.reason;
    logHost('error', (reason && reason.message) || String(reason || 'Unhandled rejection'));
  });
})();
`.trim();
}
