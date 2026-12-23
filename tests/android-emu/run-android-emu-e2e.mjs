/**
 * Android 12 (API 31 / WebView 91) True-Native Emulator E2E Regression Suite.
 *
 * Drives the real installed `app.unbound.story` Debug APK over WebView DevTools CDP
 * while hosting a local OpenAI-compatible HTTP + SSE server reachable from the emulator
 * via `http://10.0.2.2:<port>/v1` (exercising real Java `UnboundBridge` streaming,
 * real `capacitor-sqlite`, real `capacitor-filesystem`, and real `android-keystore`).
 *
 * Usage:
 *   node tests/android-emu/run-android-emu-e2e.mjs --adb <adb.exe> --serial <emulator-N> --shots <dir> [--cdp-port 9222]
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { runStage2Native, stage2Reply } from './stage2-native.mjs';
import { runStage4 } from './stage4-native.mjs';
import { runLargeBooks } from './stage4-largebooks.mjs';
import { answer, action as vectorAction, embeddings } from '../settings/walk.mjs';
import { runStage3Native } from './stage3-native.mjs';

// ---------------------------------------------------------------------------
// CLI Arguments
// ---------------------------------------------------------------------------
function getArg(flag, fallback = '') {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return fallback;
}

const adbPath = getArg('--adb', 'D:\\DevTools\\android-sdk\\platform-tools\\adb.exe');
const serial = getArg('--serial');
assert.match(serial, /^emulator-\d+$/, 'Pass the target Android emulator serial with --serial');
const shotsDir = getArg('--shots', path.resolve('tmp-android-emu-shots'));
const cdpPort = Number(getArg('--cdp-port', '9222'));
fs.mkdirSync(shotsDir, { recursive: true });

// ---------------------------------------------------------------------------
// Helpers: Screenshot + Styled EPUB Fixture Generator
// ---------------------------------------------------------------------------
function captureAndroidScreen(filename) {
  const remote = `/sdcard/ub_e2e_${filename}`;
  const local = path.join(shotsDir, filename);
  execFileSync(adbPath, ['-s', serial, 'shell', 'screencap', '-p', remote], { stdio: 'ignore' });
  execFileSync(adbPath, ['-s', serial, 'pull', remote, local], { stdio: 'ignore' });
  return local;
}

// Runs in the tested WebView. Sample the interior, allowing for the top system bar
// outside the WebView, antialiased glyphs, and minor GPU colour rounding.
async function checkReaderPaint(base64) {
  const preview = document.querySelector('[data-testid="reader-typography-preview"]');
  const rect = preview.getBoundingClientRect();
  const rgb = getComputedStyle(preview).backgroundColor.match(/\d+/g).map(Number);
  const image = new Image();
  image.src = 'data:image/png;base64,' + base64;
  await image.decode();
  const scale = image.naturalWidth / innerWidth;
  const bars = Math.max(0, image.naturalHeight - innerHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, (rect.x + rect.width * 0.2) * scale,
    (rect.y + rect.height * 0.3) * scale + bars / 2,
    rect.width * 0.6 * scale, rect.height * 0.4 * scale, 0, 0, 32, 32);
  const pixels = ctx.getImageData(0, 0, 32, 32).data;
  let matches = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (rgb.every((c, k) => Math.abs(c - pixels[i + k]) <= 3)) matches++;
  }
  return matches > 32 * 32 / 2;
}

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function createStoreZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data, 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, name, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, name);
    offset += lh.length + name.length + data.length;
  }
  const cd = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, cd, eocd]);
}

function buildStyledChineseEpub() {
  return createStoreZip([
    { name: 'mimetype', data: 'application/epub+zip' },
    {
      name: 'META-INF/container.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    },
    {
      name: 'OEBPS/style.css',
      data: `.cover-box { text-align: center; margin: 1.4em 0 1.2em; padding: 1em; border: 1px solid #c5b6a3; }
h1.chapter-title { text-align: center; font-size: 1.45em; letter-spacing: 0.12em; margin: 1.2em 0 0.8em; }
p.epigraph { text-align: right; font-style: italic; opacity: 0.78; margin: 0 0 1.2em; }
p.body { text-indent: 2em; margin: 0.7em 0; }`,
    },
    {
      name: 'OEBPS/ch1.xhtml',
      data: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章 雾中来客</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><div class="cover-box"><strong>未完 Android 12 回归典藏样本</strong><div>WebView 91 原书作者 CSS 校验</div></div><h1 class="chapter-title">第一章 雾中来客</h1><p class="epigraph">—— “雨落青石阶，旧卷未封缄。”</p><p class="body">子时刚过，长街尽头的雾气便贴着石板蔓延开来。提灯人站在廊檐之下，听见远处传来三声迟缓的更鼓。</p><p class="body">桌案上摊着一本未曾署名的旧录，墨迹尚未干透。居中标题、右对齐题记与首行两字缩进，都应当在 Android 12 WebView 91 上原样保留。</p></body></html>`,
    },
    {
      name: 'OEBPS/ch2.xhtml',
      data: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章 断碑残页</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><h1 class="chapter-title">第二章 断碑残页</h1><p class="body">第二章无缝衔接到第一卷下方，像一张连成长条的宣纸长卷，下滑即可一路读下去。</p></body></html>`,
    },
    {
      name: 'OEBPS/toc.ncx',
      data: `<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="emu-e2e-1"/></head><docTitle><text>雾中旧录</text></docTitle><navMap><navPoint id="n1" playOrder="1"><navLabel><text>第一章 雾中来客</text></navLabel><content src="ch1.xhtml"/></navPoint><navPoint id="n2" playOrder="2"><navLabel><text>第二章 断碑残页</text></navLabel><content src="ch2.xhtml"/></navPoint></navMap></ncx>`,
    },
    {
      name: 'OEBPS/content.opf',
      data: `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>雾中旧录</dc:title><dc:creator>测试作者</dc:creator><dc:language>zh</dc:language><dc:identifier id="uid">emu-e2e-1</dc:identifier></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    },
  ]);
}

// ---------------------------------------------------------------------------
// Local Real HTTP + SSE Server (Reached by Emulator at http://10.0.2.2:<port>)
// ---------------------------------------------------------------------------
function startLocalOpenAIServer() {
  const telemetry = {
    modelsHits: 0,
    vectorCalls: [],
    modelsAuthHeaders: [],
    chatHits: 0,
    chatAuthHeaders: [],
    imageHits: 0,
    imageSizes: [],
    imageAuthHeaders: [],
    lastImagePrompt: '',
    lastChatPrompt: '',
    abortedStreams: 0,
    abortStream: null,
  };

  // Real, non-square artwork distinguishes scene variants from adopted portraits on disk.
  const scene = fs.readFileSync(new URL('../fixtures/stage2-scene.png', import.meta.url), 'base64');
  const retake = fs.readFileSync(new URL('../fixtures/stage2-retake.png', import.meta.url), 'base64');
  const portrait = fs.readFileSync(new URL('../fixtures/stage2-portrait.png', import.meta.url), 'base64');

  const server = http.createServer(async (req, res) => {
    const url = req.url || '/';

    if (req.method === 'POST' && url === '/v1/embeddings') {
      const parts = [];
      for await (const c of req) parts.push(c);
      const {model,input} = JSON.parse(Buffer.concat(parts).toString('utf8'));
      telemetry.vectorCalls.push({model,input,authorized:Boolean(req.headers.authorization)});
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(JSON.stringify(embeddings(input)));
      return;
    }
    if (req.method === 'POST' && url === '/v1/images/generations') {
      telemetry.imageHits += 1;
      telemetry.imageAuthHeaders.push(req.headers.authorization || '');
      const bodyChunks = [];
      for await (const c of req) bodyChunks.push(c);
      try {
        const parsed = JSON.parse(Buffer.concat(bodyChunks).toString('utf8'));
        telemetry.lastImagePrompt = String(parsed.prompt || '');
        telemetry.imageSizes.push(parsed.size);
      } catch {
        telemetry.lastImagePrompt = '';
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      const picture = telemetry.lastImagePrompt.startsWith('【角色定妆照') ? portrait :
        telemetry.lastImagePrompt.includes('【重拍微调】') ? retake : scene;
      res.end(JSON.stringify({ data: [{ b64_json: picture }] }));
      return;
    }

    if (req.method === 'GET' && url === '/v1/models') {
      telemetry.modelsHits += 1;
      telemetry.modelsAuthHeaders.push(req.headers.authorization || '');
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'unbound-emu-sse-model', object: 'model' },
            { id: 'unbound-emu-backup-model', object: 'model' },
          ],
        }),
      );
      return;
    }

    if (req.method === 'POST' && url === '/v1/chat/completions') {
      telemetry.chatHits += 1;
      telemetry.chatAuthHeaders.push(req.headers.authorization || '');
      const bodyChunks = [];
      for await (const c of req) bodyChunks.push(c);
      const bodyText = Buffer.concat(bodyChunks).toString('utf8');
      telemetry.lastChatPrompt = bodyText;
      // Earlier actions remain in the transcript. Only the current turn can trigger a fixture.
      const messages = JSON.parse(bodyText).messages;
      const action = messages.filter((m) => m.role === 'user').at(-1)?.content || '';
      const isAbortTest = action === 'ABORT_ME_STREAM';
      const isBadMemoryTest = action === 'TRIGGER_BAD_MEMORY_LEDGER';
      const isMemoryRepairReq = bodyText.includes('故事场记校验器');

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });

      const writeDelta = (content) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-emu',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: { content }, finish_reason: null }],
          })}\n\n`,
        );
      };

      if (isMemoryRepairReq) {
        const repairJson = JSON.stringify([
          {
            kind: 'possession',
            subject: '铜钥匙',
            value: '阿宁',
            evidence: '阿宁从我手里接过了铜钥匙。',
          },
        ]);
        writeDelta(repairJson);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      const reply = action.includes(vectorAction) ? [answer] : stage2Reply(messages, action);
      if (reply) {
        for (const part of reply) {
          writeDelta(part);
          await new Promise((r) => setTimeout(r, 70));
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (isBadMemoryTest) {
        for (const piece of ['廊下火光一闪，', '阿宁从我手里接过了铜钥匙。', '\n<UB_MEMORY_V1>\n{malformed_json']) {
          writeDelta(piece);
          await new Promise((r) => setTimeout(r, 70));
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (isAbortTest) {
        const probe = { chunks: 0, closed: false, ended: false };
        telemetry.abortStream = probe;
        res.once('close', () => {
          probe.closed = true;
          probe.ended = res.writableEnded;
          if (!probe.ended) telemetry.abortedStreams += 1;
        });
        for (let i = 1; i <= 25; i++) {
          if (probe.closed) return;
          probe.chunks = i;
          writeDelta(`慢速流第${i}段……`);
          await new Promise((r) => setTimeout(r, 250));
        }
        if (!probe.closed) {
          res.write('data: [DONE]\n\n');
          res.end();
        }
        return;
      }

      const sandboxCardHtml = [
        '\n```html\n',
        '<div id="emu-card" style="padding:10px;font-family:sans-serif;border:1px solid #c5b6a3;border-radius:8px;background:#faf7f2">',
        '<strong id="iso-status">CHECKING</strong>',
        '<button id="emu-var-btn" style="margin-left:8px;padding:4px 10px">写入沙盒变量</button>',
        '</div>',
        '<script>',
        'let isolated = true;',
        'try { void window.parent.document.title; isolated = false; } catch {}',
        'try { void window.localStorage.length; isolated = false; } catch {}',
        'document.getElementById("iso-status").textContent = isolated ? "EMU_ISOLATED_OK" : "BREACH";',
        'if (isolated && window.UnboundCardBridge && window.UnboundCardBridge.getVar("emu_card_ping") !== "ok_api31") {',
        '  window.UnboundCardBridge.setVar("emu_card_ping", "ok_api31");',
        '}',
        'document.getElementById("emu-var-btn").addEventListener("click", () => {',
        '  window.UnboundCardBridge.setVar("emu_card_ping", "clicked_api31");',
        '});',
        '</script>\n',
        '```\n',
      ].join('');

      const chunks = [
        '【原生 Android SSE 实测】',
        '雨丝顺着青瓦滑落，',
        '廊下孤灯在夜风中微微摇曳。',
        '这行文字正经由 Java UnboundBridge 逐块推送至 WebView 91。',
        sandboxCardHtml,
      ];

      for (const piece of chunks) {
        writeDelta(piece);
        await new Promise((r) => setTimeout(r, 90));
      }
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Not found: ${req.method} ${url}` }));
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '0.0.0.0', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, telemetry });
    });
  });
}

// ---------------------------------------------------------------------------
// Minimal Raw CDP Client (Works reliably on Android 12 Chromium 91 WebView)
// ---------------------------------------------------------------------------
async function connectWebViewCdp(port) {
  let target = null;
  for (let i = 0; i < 20; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => /^https:\/\/localhost(?:\/|$)/.test(t.url || ''));
      if (target?.webSocketDebuggerUrl) break;
    } catch {
      // retry while WebView socket warms up
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  if (!target?.webSocketDebuggerUrl) {
    throw new Error(`No Android WebView DevTools target on http://127.0.0.1:${port}`);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });

  let seq = 1;
  const inflight = new Map();
  const runtimeErrors = [];

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      const text =
        msg.params?.exceptionDetails?.exception?.description ||
        msg.params?.exceptionDetails?.text ||
        'Unknown runtime exception';
      runtimeErrors.push(text);
    }
    if (msg.id && inflight.has(msg.id)) {
      const { res, rej } = inflight.get(msg.id);
      inflight.delete(msg.id);
      if (msg.error) rej(new Error(JSON.stringify(msg.error)));
      else res(msg.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = seq++;
      inflight.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Runtime.enable');

  const evalJs = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      const detail =
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        JSON.stringify(result.exceptionDetails);
      throw new Error(`CDP Runtime.evaluate exception: ${detail}`);
    }
    return result.result?.value;
  };

  return { ws, evalJs, runtimeErrors, target };
}

// Shared DOM utility injected once into the WebView page for clean React 19 interactions
const DOM_HELPERS = `
window.__ubE2e = {
  sleep(ms) { return new Promise((r) => setTimeout(r, ms)); },
  async waitFor(fn, timeoutMs = 15000, label = 'condition') {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const v = fn();
      if (v) return v;
      await this.sleep(150);
    }
    throw new Error('Timeout waiting for ' + label);
  },
  setReactValue(el, value) {
    if (!el) throw new Error('Element not found for setReactValue');
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  },
  all(id) { return Array.from(document.querySelectorAll('[data-testid="' + id + '"]')); },
  async ready(id, index = 0) {
    return this.waitFor(() => {
      const elements = this.all(id);
      const el = elements[index < 0 ? elements.length + index : index];
      return el && !el.disabled && el.getClientRects().length ? el : null;
    }, 10000, 'visible and enabled ' + id + '[' + index + ']');
  },
  async tap(id, index = 0) {
    const el = await this.ready(id, index);
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el.click();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  },
  async fill(id, value) {
    const el = await this.ready(id);
    this.setReactValue(el, value);
    await this.waitFor(() => el.value === value, 4000, id + ' value');
  },
  async openPanel(name) {
    await this.tap('btn-open-theater-drawer');
    await this.tap('drawer-tab-' + name);
  },
  async changePanel(name) {
    await this.tap('btn-sheet-back');
    await this.tap('drawer-tab-' + name);
  },
  async closeSheet() {
    await this.tap('btn-close-sheet');
    await this.waitFor(() => !this.all('btn-close-sheet').length, 5000, 'dismiss stage sheet');
  },
  clickTab(name) {
    const tab = Array.from(document.querySelectorAll('[role="tab"], .ub-tab'))
      .find((el) => el.textContent?.trim() === name);
    if (!tab) throw new Error('Tab not found: ' + name);
    tab.click();
  },
  clickButtonByText(text) {
    const btn = Array.from(document.querySelectorAll('button'))
      .find((b) => !b.disabled && b.textContent?.trim() === text);
    if (!btn) throw new Error('Enabled button not found: ' + text);
    btn.click();
  },
  isOpaqueColor(cssColor) {
    if (!cssColor || cssColor === 'transparent') return false;
    const m = cssColor.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return false;
    const parts = m[1].split(',').map((s) => Number(s.trim()));
    if (parts.length === 4) return parts[3] >= 0.99;
    return parts.length === 3;
  }
};
`;

// ---------------------------------------------------------------------------
// Main Test Runner
// ---------------------------------------------------------------------------
const results = [];
async function runCase(name, fn) {
  const start = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - start;
    results.push({ name, status: 'PASS', ms, detail });
    console.log(`  [PASS] ${name} (${ms}ms) ${detail ? '— ' + detail : ''}`);
  } catch (err) {
    const ms = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    results.push({ name, status: 'FAIL', ms, error: message });
    console.error(`  [FAIL] ${name} (${ms}ms) — ${message}`);
    throw err;
  }
}

async function main() {
  const { server, port, telemetry } = await startLocalOpenAIServer();
  const lanBaseUrl = `http://10.0.2.2:${port}/v1`;
  console.log(`Local OpenAI SSE test server listening on 0.0.0.0:${port} (emulator URL: ${lanBaseUrl})`);

  const cdp = await connectWebViewCdp(cdpPort);
  console.log(`Connected to Android WebView: ${cdp.target.url}`);

  try {
    // Wait for initial navigation to https://localhost/ and #root DOM before injecting helpers
    let ready = false;
    for (let i = 0; i < 40; i++) {
      ready = await cdp.evalJs(
        `location.origin === 'https://localhost' && !!document.getElementById('root') && document.readyState !== 'loading'`,
      );
      if (ready) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(ready, true, 'Unbound WebView document did not load on https://localhost');
    await cdp.evalJs(DOM_HELPERS);

    // -----------------------------------------------------------------------
    // Case 1: Native Storage + Filesystem + AndroidKeyStore + WebView 91 Polyfills
    // -----------------------------------------------------------------------
    await runCase('1. Native SQLite + Filesystem + AndroidKeyStore & WebView 91 Polyfills', async () => {
      // Wait for ES module bundle + polyfills + native SQLite init + React app shell to mount
      const envInfo = await cdp.evalJs(`(async () => {
        try {
          await window.__ubE2e.waitFor(
            () => document.querySelector('.ub-tabbar') && typeof Object.groupBy === 'function',
            20000,
            'Unbound app shell mount & polyfills',
          );
        } catch (err) {
          throw new Error(
            err.message +
              ' [href=' + location.href +
              ', readyState=' + document.readyState +
              ', hasGroupBy=' + (typeof Object.groupBy) +
              ', body=' + (document.body?.innerText || '').slice(0, 180) + ']'
          );
        }
        return {
          ua: navigator.userAgent,
          hasGroupBy: typeof Object.groupBy === 'function',
          hasMapGroupBy: typeof Map.groupBy === 'function',
          hasArrayAt: typeof Array.prototype.at === 'function',
          hasPromiseWithResolvers: typeof Promise.withResolvers === 'function',
        };
      })()`);

      assert.match(envInfo.ua, /Android 12/i, `Expected Android 12 WebView UA, got ${envInfo.ua}`);
      assert.match(envInfo.ua, /\bChrome\/91\./, `Expected WebView 91, got ${envInfo.ua}`);
      assert.equal(envInfo.hasGroupBy, true, 'Object.groupBy polyfill missing');
      assert.equal(envInfo.hasMapGroupBy, true, 'Map.groupBy polyfill missing');
      assert.equal(envInfo.hasArrayAt, true, 'Array.prototype.at missing');
      assert.equal(envInfo.hasPromiseWithResolvers, true, 'Promise.withResolvers missing');

      // Open Settings & execute native Storage/Files/Vault self-test
      const { probeText, initMs, paintMs, roundTripMs } = await cdp.evalJs(`(async () => {
        const entered = performance.now();
        window.__ubE2e.clickTab('设置');
        await window.__ubE2e.tap('settings-advanced');
        const btn = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="btn-run-storage-probe"]'),
          8000,
          'storage probe button',
        );
        // A cold AVD may still be delivering the vault metadata when Settings first renders.
        // Check readiness independently. The actual round trip keeps its original 10s budget.
        const result = document.querySelector('[data-testid="storage-probe-result"]');
        await window.__ubE2e.waitFor(
          () => !btn.disabled && btn.dataset.state === 'idle',
          20000, 'native backend initialization',
        );
        if (!result.textContent.includes('尚未运行')) throw Error('Native vault info unavailable');
        const initialized = performance.now();
        btn.scrollIntoView({ block: 'center' });
        // CDP can see the DOM before Android has presented the first settings frame.
        // Require a painted, hittable control. No storage calls are made to warm it up.
        let presented = false;
        requestAnimationFrame(() => requestAnimationFrame(() => { presented = true; }));
        await window.__ubE2e.waitFor(() => {
          if (!presented || btn.disabled) return false;
          const { left, top, width, height } = btn.getBoundingClientRect();
          return btn.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        }, 20000, 'storage probe control presented and hittable');
        const started = performance.now();
        btn.click();
        await window.__ubE2e.waitFor(() => {
          if (/自检失败|不匹配/.test(result.textContent)) throw Error('Native storage round trip failed');
          return !btn.disabled && btn.dataset.state === 'idle' && result.textContent.includes('全部通过');
        }, 10000, 'storage probe pass');
        return {
          probeText: result.textContent.trim(),
          initMs: Math.round(initialized - entered),
          paintMs: Math.round(started - initialized),
          roundTripMs: Math.round(performance.now() - started),
        };
      })()`);

      assert.match(probeText, /capacitor-sqlite/, `Expected capacitor-sqlite backend, got: ${probeText}`);
      assert.match(probeText, /capacitor-filesystem/, `Expected capacitor-filesystem backend, got: ${probeText}`);
      assert.match(probeText, /android-keystore/, `Expected android-keystore backend, got: ${probeText}`);
      return `WebView=${envInfo.ua.match(/Chrome\/[\d.]+/)?.[0] || 'unknown'}, init=${initMs}ms, paint=${paintMs}ms, roundTrip=${roundTripMs}ms, ${probeText}`;
    });

    // -----------------------------------------------------------------------
    // Case 2: Mobile Viewport Dock Pinning + Tall Scroll + Solid Opacity
    // -----------------------------------------------------------------------
    await runCase('2. Mobile Bottom Dock Pinning, Opaque Surfaces & Tall Page Scrolling', async () => {
      const layout = await cdp.evalJs(`(async () => {
        await window.__ubE2e.tap('settings-back');
        await window.__ubE2e.tap('settings-appearance');
        await window.__ubE2e.sleep(250);
        const main = document.querySelector('.ub-main');
        const tabbar = document.querySelector('.ub-tabbar');
        const tabRect = tabbar.getBoundingClientRect();
        const dockBg = getComputedStyle(tabbar).backgroundColor;
        const canScrollSettings = main.scrollHeight > main.clientHeight + 20;
        main.scrollTop = main.scrollHeight;
        await window.__ubE2e.sleep(150);
        const scrolledSettings = main.scrollTop;

        window.__ubE2e.clickTab('工坊');
        await window.__ubE2e.sleep(250);
        const tavernScrollable = main.scrollHeight > main.clientHeight;
        const tabRectTavern = tabbar.getBoundingClientRect();

        return {
          innerHeight: window.innerHeight,
          dockBottom: Math.round(tabRect.bottom),
          dockBottomTavern: Math.round(tabRectTavern.bottom),
          dockOpaque: window.__ubE2e.isOpaqueColor(dockBg),
          dockBg,
          canScrollSettings,
          scrolledSettings: Math.round(scrolledSettings),
          tavernScrollable,
        };
      })()`);

      assert.equal(layout.dockOpaque, true, `Bottom dock should be opaque, got ${layout.dockBg}`);
      assert.ok(
        Math.abs(layout.dockBottom - layout.innerHeight) <= 3,
        `Bottom dock floating! bottom=${layout.dockBottom}, innerHeight=${layout.innerHeight}`,
      );
      assert.ok(
        Math.abs(layout.dockBottomTavern - layout.innerHeight) <= 3,
        `Bottom dock shifted on Tavern! bottom=${layout.dockBottomTavern}, innerHeight=${layout.innerHeight}`,
      );
      assert.equal(layout.canScrollSettings, true, 'Settings view should be scrollable');
      assert.ok(layout.scrolledSettings > 50, `Settings failed to scroll: scrollTop=${layout.scrolledSettings}`);
      return `dockBottom=${layout.dockBottom}/${layout.innerHeight}, settingsScrollTop=${layout.scrolledSettings}`;
    });

    // -----------------------------------------------------------------------
    // Case 3: Styled EPUB & TXT Reader on Android 12 WebView 91 + Opaque HUD + Canon Handoff
    // -----------------------------------------------------------------------
    await runCase('3. Styled EPUB Author CSS, Clean Reading Mode, Opaque HUD & Canon Handoff', async () => {
      const epubB64 = buildStyledChineseEpub().toString('base64');
      const txtB64 = Buffer.from(
        '第一章 青石长街\n\n夜雨潇潇，灯火微明。\n\n第二章 墨卷重开\n\n纸页翻动，风声渐急。',
        'utf8',
      ).toString('base64');

      await cdp.evalJs(`(async () => {
        window.__ubE2e.clickTab('书架');
        const input = await window.__ubE2e.waitFor(
          () => document.querySelector('input[type="file"][accept*=".epub"]'),
          8000,
          'book file input',
        );
        const toFile = (b64, name, type) => {
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return new File([bytes], name, { type });
        };
        const dt = new DataTransfer();
        dt.items.add(toFile(${JSON.stringify(epubB64)}, '雾中旧录.epub', 'application/epub+zip'));
        dt.items.add(toFile(${JSON.stringify(txtB64)}, '青石夜录.txt', 'text/plain'));
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await window.__ubE2e.waitFor(
          () => {
            const cards = Array.from(document.querySelectorAll('[data-testid="book-card"]'));
            const texts = cards.map((c) => c.textContent || '');
            return texts.some((t) => t.includes('雾中旧录')) && texts.some((t) => t.includes('青石夜录'));
          },
          15000,
          'imported EPUB and TXT book cards on bookshelf',
        );
        await window.__ubE2e.sleep(300);
      })()`);

      captureAndroidScreen('01-bookshelf-books.png');

      // Open the EPUB book specifically (using data-testid="book-card") & verify author CSS on Chromium 91
      const epubMetrics = await cdp.evalJs(`(async () => {
        const cards = Array.from(document.querySelectorAll('[data-testid="book-card"]'));
        const epubCard = cards.find((el) => el.textContent?.includes('雾中旧录'));
        if (!epubCard) throw new Error('EPUB book-card 雾中旧录 not found');
        const readBtn = epubCard.querySelector('[data-testid="btn-open-book"]');
        if (!readBtn) throw new Error('EPUB btn-open-book not found');
        readBtn.click();

        const iframe = await window.__ubE2e.waitFor(() => {
          const f = document.querySelector('[data-testid="epub-section-frame-0"]');
          return f && f.contentDocument?.querySelector('h1.chapter-title') ? f : null;
        }, 20000, 'EPUB section 0 iframe');
        await window.__ubE2e.sleep(1000);

        const doc = iframe.contentDocument;
        const h1 = doc.querySelector('h1.chapter-title');
        const epigraph = doc.querySelector('p.epigraph');
        const bodyP = doc.querySelector('p.body');
        const hudTop = document.querySelector('.ub-reader-hud-top');
        const footer = document.querySelector('[data-testid="reader-footer-bar"]');
        return {
          iframeHeight: Math.round(iframe.getBoundingClientRect().height),
          h1Align: getComputedStyle(h1).textAlign,
          epigraphAlign: getComputedStyle(epigraph).textAlign,
          bodyIndentPx: parseFloat(getComputedStyle(bodyP).textIndent),
          hudHiddenInitially: hudTop ? hudTop.classList.contains('is-hidden') : true,
          footerBg: footer ? getComputedStyle(footer).backgroundColor : null,
          footerOpaque: footer ? window.__ubE2e.isOpaqueColor(getComputedStyle(footer).backgroundColor) : false,
        };
      })()`);

      assert.equal(epubMetrics.h1Align, 'center', `EPUB h1 must be centered, got ${epubMetrics.h1Align}`);
      assert.equal(epubMetrics.epigraphAlign, 'right', `EPUB epigraph must be right-aligned, got ${epubMetrics.epigraphAlign}`);
      assert.ok(epubMetrics.bodyIndentPx >= 24, `EPUB paragraph indent lost: ${epubMetrics.bodyIndentPx}px`);
      assert.equal(epubMetrics.hudHiddenInitially, true, 'Reader HUD must be hidden initially for clean reading');
      assert.equal(epubMetrics.footerOpaque, true, `Reader footer bar must be opaque, got ${epubMetrics.footerBg}`);

      captureAndroidScreen('02-epub-clean.png');

      // Toggle Reader HUD & assert 100% opaque top & bottom bars (zero color-mix IACVT collapse!)
      const hudCheck = await cdp.evalJs(`(async () => {
        const menuBtn = document.querySelector('[data-testid="btn-toggle-reader-hud"]');
        if (!menuBtn) throw new Error('btn-toggle-reader-hud not found');
        menuBtn.click();
        await window.__ubE2e.sleep(450);
        const top = document.querySelector('.ub-reader-hud-top');
        const bottom = document.querySelector('.ub-reader-hud-bottom');
        const topBg = top ? getComputedStyle(top).backgroundColor : null;
        const bottomBg = bottom ? getComputedStyle(bottom).backgroundColor : null;
        return {
          topVisible: Boolean(top && !top.classList.contains('is-hidden')),
          bottomVisible: Boolean(bottom && !bottom.classList.contains('is-hidden')),
          topBg,
          bottomBg,
          topOpaque: window.__ubE2e.isOpaqueColor(topBg),
          bottomOpaque: window.__ubE2e.isOpaqueColor(bottomBg),
        };
      })()`);

      assert.equal(hudCheck.topVisible, true, 'Top reader HUD did not appear');
      assert.equal(hudCheck.bottomVisible, true, 'Bottom reader HUD did not appear');
      assert.equal(hudCheck.topOpaque, true, `Top HUD collapsed to transparent: ${hudCheck.topBg}`);
      assert.equal(hudCheck.bottomOpaque, true, `Bottom HUD collapsed to transparent: ${hudCheck.bottomBg}`);

      captureAndroidScreen('03-epub-hud.png');

      // Tap "从此处入戏" -> verify canon handoff into Theater
      const handoffOk = await cdp.evalJs(`(async () => {
        window.__ubE2e.clickButtonByText('从此处入戏');
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="input-theater-action"]'),
          8000,
          'theater composer after canon handoff',
        );
        return document.body.innerText.includes('雾中旧录');
      })()`);
      assert.equal(handoffOk, true, 'Theater did not display canon handoff title 雾中旧录');
      return `h1=center, epigraph=right, indent=${epubMetrics.bodyIndentPx}px, HUD=${hudCheck.topBg}`;
    });

    // -----------------------------------------------------------------------
    // Case 4: Unconfigured Draft + Real Java UnboundBridge LAN HTTP SSE + KeyStore + Sandbox Card + Abort
    // -----------------------------------------------------------------------
    await runCase('4. Real Java UnboundBridge LAN HTTP SSE, KeyStore Auth, Sandboxed Card & Stream Abort', async () => {
      // 4a. Unconfigured Theater allows typing draft + safely appending suggestion chip without leaving Theater
      const draftCheck = await cdp.evalJs(`(async () => {
        const input = await window.__ubE2e.ready('input-theater-action');
        window.__ubE2e.setReactValue(input, '先试探门外动静');
        await window.__ubE2e.tap('btn-toggle-suggestions');
        await window.__ubE2e.tap('action-suggestion-chip');
        await window.__ubE2e.ready('draft-append-banner');
        const val = document.querySelector('[data-testid="input-theater-action"]').value;
        const stillInTheater = Boolean(document.querySelector('[data-testid="btn-configure-model-inline"]'));
        await window.__ubE2e.tap('btn-confirm-append-draft');
        await window.__ubE2e.waitFor(() => input.value.startsWith('先试探门外动静\\n'), 5000, 'preserve draft on append');
        return { val, stillInTheater };
      })()`);
      assert.equal(draftCheck.stillInTheater, true, 'Draft editing should not auto-redirect to Settings');
      assert.ok(draftCheck.val.includes('先试探门外动静'), `Draft was overwritten: ${draftCheck.val}`);
      assert.equal(draftCheck.val, '先试探门外动静', 'Suggestion modified the draft before confirmation');
      assert.equal(telemetry.chatHits, 0, 'Local suggestions sent a network request');

      // 4b. Configure LAN HTTP endpoint (http://10.0.2.2:<port>/v1) + KeyStore API Key + fetch /models via real Java UnboundBridge
      const routeResult = await cdp.evalJs(`(async () => {
        window.__ubE2e.clickTab('设置');
        await window.__ubE2e.tap('settings-routes');
        await window.__ubE2e.tap('route-add');
        const urlInput = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="input-endpoint-url"]'),
          8000,
          'endpoint url input',
        );
        window.__ubE2e.setReactValue(urlInput, ${JSON.stringify(lanBaseUrl)});
        await window.__ubE2e.sleep(250);

        const approveBox = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="checkbox-approve-cleartext"]'),
          5000,
          'cleartext approval checkbox',
        );
        const fetchBtnBefore = Array.from(document.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('拉取 /models'));
        const blockedBeforeApproval = Boolean(fetchBtnBefore && fetchBtnBefore.disabled);

        approveBox.click();
        await window.__ubE2e.sleep(150);

        const keyInput = document.querySelector('input[type="password"]');
        window.__ubE2e.setReactValue(keyInput, 'sk-android12-keystore-e2e');
        await window.__ubE2e.sleep(150);

        window.__ubE2e.clickButtonByText('拉取 /models 列表');
        await window.__ubE2e.waitFor(
          () => document.body.innerText.includes('成功拉取 2 个模型'),
          12000,
          'models fetch success',
        );

        const selector = await window.__ubE2e.ready('select-fetched-model');
        if (selector.value) throw Error('unexpected automatic model selection');
        await window.__ubE2e.fill('select-fetched-model', selector.options[1].value);
        const saveBtn = await window.__ubE2e.ready('btn-save-route');
        saveBtn.click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="model-route-item"]'),
          8000,
          'saved model route item',
        );

        return {
          blockedBeforeApproval,
          modelValue: document.querySelector('[data-testid="route-model"]')?.textContent.trim(),
          routeText: document.querySelector('[data-testid="model-route-item"]')?.textContent?.trim(),
        };
      })()`);

      assert.equal(routeResult.blockedBeforeApproval, true, 'Cleartext HTTP must require explicit approval before fetch');
      assert.equal(
        routeResult.modelValue,
        'unbound-emu-backup-model',
        `Expected alphabetically first fetched model, got ${routeResult.modelValue}`,
      );
      assert.ok(telemetry.modelsHits >= 1, 'Host /v1/models was not hit by Android Java UnboundBridge');
      assert.equal(
        telemetry.modelsAuthHeaders[0],
        'Bearer sk-android12-keystore-e2e',
        `Unexpected /models Authorization header: ${telemetry.modelsAuthHeaders[0]}`,
      );

      // 4c. Return to Theater, send real prompt -> stream live SSE over Java UnboundBridge -> verify sandboxed HTML card isolation + bridge variable sync!
      const sseCheck = await cdp.evalJs(`(async () => {
        window.__ubE2e.clickTab('剧场');
        const composer = await window.__ubE2e.ready('input-theater-action');
        await window.__ubE2e.waitFor(() => composer.value.startsWith('先试探门外动静\\n'), 5000, 'reopened action draft');
        window.__ubE2e.setReactValue(composer, '推开木门，查看屋中动静');
        await window.__ubE2e.sleep(150);
        const sendBtn = await window.__ubE2e.waitFor(
          () => {
            const b = document.querySelector('[data-testid="btn-send-action"]');
            return b && !b.disabled ? b : null;
          },
          5000,
          'send button',
        );
        sendBtn.click();

        await window.__ubE2e.waitFor(
          () =>
            document.body.innerText.includes('这行文字正经由 Java UnboundBridge 逐块推送至 WebView 91') &&
            !document.querySelector('[data-testid="btn-abort-stream"]'),
          15000,
          'SSE streaming completion',
        );

        const cardIframe = await window.__ubE2e.waitFor(
          () => document.querySelector('iframe[sandbox="allow-scripts"]'),
          8000,
          'sandboxed HTML card iframe',
        );
        const sandboxAttr = cardIframe.getAttribute('sandbox');

        // Confirm host cannot synchronously read cross-origin opaque iframe DOM (proves no allow-same-origin)
        let hostBlockedFromCardDom = false;
        try {
          void cardIframe.contentDocument?.body?.innerHTML;
          hostBlockedFromCardDom = cardIframe.contentDocument === null;
        } catch {
          hostBlockedFromCardDom = true;
        }

        // Open Theater drawer to confirm whitelisted UnboundCardBridge postMessage wrote session var
        await window.__ubE2e.openPanel('session');
        const varPill = await window.__ubE2e.waitFor(
          () => Array.from(document.querySelectorAll('[data-testid="session-var-pill"]'))
            .find((el) => el.textContent?.includes('emu_card_ping=ok_api31')),
          8000,
          'sandbox bridge variable pill emu_card_ping=ok_api31',
        );
        const varText = varPill.textContent.trim();
        // Close drawer before taking screenshot of Theater stage + card
        await window.__ubE2e.closeSheet();
        await window.__ubE2e.sleep(300);

        return { sandboxAttr, hostBlockedFromCardDom, varText };
      })()`);

      assert.equal(sseCheck.sandboxAttr, 'allow-scripts', `Sandbox iframe attribute must be allow-scripts only, got ${sseCheck.sandboxAttr}`);
      assert.equal(sseCheck.hostBlockedFromCardDom, true, 'Sandboxed iframe must have opaque origin (no allow-same-origin)');
      assert.equal(sseCheck.varText, 'emu_card_ping=ok_api31', `Unexpected sandbox bridge var: ${sseCheck.varText}`);
      assert.ok(telemetry.chatHits >= 1, 'Host /v1/chat/completions was not hit');
      assert.equal(
        telemetry.chatAuthHeaders[0],
        'Bearer sk-android12-keystore-e2e',
        `KeyStore secret did not round-trip to chat Authorization header: ${telemetry.chatAuthHeaders[0]}`,
      );

      captureAndroidScreen('04-theater-native-sse.png');

      // 4d. Test mid-stream Abort via real native Java UnboundBridge cancel
      const chatsBeforeAbort = telemetry.chatHits;
      const disconnectsBeforeAbort = telemetry.abortedStreams;
      const turnsBeforeAbort = await cdp.evalJs(`(async () => {
        const count = window.__ubE2e.all('theater-turn').length;
        const composer = document.querySelector('[data-testid="input-theater-action"]');
        window.__ubE2e.setReactValue(composer, 'ABORT_ME_STREAM');
        await window.__ubE2e.sleep(150);
        document.querySelector('[data-testid="btn-send-action"]').click();

        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="btn-abort-stream"]'),
          8000,
          'abort button during slow stream',
        );
        await window.__ubE2e.waitFor(
          () => document.body.innerText.includes('慢速流第1段'),
          8000,
          'first chunk of slow stream',
        );
        return count;
      })()`);

      const probe = telemetry.abortStream;
      assert.equal(telemetry.chatHits, chatsBeforeAbort + 1, 'Expected one slow chat request');
      assert.ok(probe && !probe.closed && probe.chunks > 0 && probe.chunks < 25, 'Slow SSE was not live before abort');
      await cdp.evalJs(`(async () => {
        await window.__ubE2e.tap('btn-abort-stream');
        await window.__ubE2e.waitFor(
          () => !document.querySelector('[data-testid="btn-abort-stream"]'),
          8000,
          'stream stopped after abort',
        );
      })()`);

      // Hiding the button and discarding late deltas cannot prove the HTTP transport stopped.
      const deadline = Date.now() + 8000;
      while (!probe.closed && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
      assert.ok(probe.closed && !probe.ended && probe.chunks < 25, `Server did not see an early disconnect: ${JSON.stringify(probe)}`);
      assert.equal(telemetry.abortedStreams, disconnectsBeforeAbort + 1, 'Expected one premature SSE disconnect');

      const abortCheck = await cdp.evalJs(`(async () => {
        await window.__ubE2e.sleep(300);
        const turns = window.__ubE2e.all('theater-turn');
        return {
          turnCount: turns.length,
          preservedAction: turns[turns.length - 1]?.innerText.includes('ABORT_ME_STREAM'),
          preservedPreviousTurn: document.body.innerText.includes('【原生 Android SSE 实测】'),
          noFinalChunk25: !document.body.innerText.includes('慢速流第25段'),
        };
      })()`);

      assert.equal(telemetry.chatHits, chatsBeforeAbort + 1, 'Aborted request was sent again');
      assert.equal(abortCheck.turnCount, turnsBeforeAbort + 1, 'Aborted response left a partial turn');
      assert.equal(abortCheck.preservedAction, true, 'Aborting stream lost the submitted action');
      assert.equal(abortCheck.preservedPreviousTurn, true, 'Aborting stream damaged previous saved turns');
      assert.equal(abortCheck.noFinalChunk25, true, 'Stream did not stop after clicking 中止');

      return `modelsHits=${telemetry.modelsHits}, chatHits=${telemetry.chatHits}, authKeyStore=OK, sandbox=allow-scripts, abort=OK, serverDisconnectAfterChunks=${probe.chunks}/25`;
    });

    // -----------------------------------------------------------------------
    // Case 5: Slice 2 — Lossless Memory Failure + Explicit Repair Preview + Non-Destructive Branch Fork
    // -----------------------------------------------------------------------
    await runCase('5. Slice 2: Lossless Memory Pending, Explicit Repair Preview & Local Branch Fork', async () => {
      // 5a. Send prompt that triggers malformed <UB_MEMORY_V1> tail -> prose must survive & stay hidden from marker
      const pendingCheck = await cdp.evalJs(`(async () => {
        const composer = document.querySelector('[data-testid="input-theater-action"]');
        window.__ubE2e.setReactValue(composer, 'TRIGGER_BAD_MEMORY_LEDGER');
        await window.__ubE2e.sleep(150);
        document.querySelector('[data-testid="btn-send-action"]').click();
        await window.__ubE2e.waitFor(
          () =>
            document.body.innerText.includes('阿宁从我手里接过了铜钥匙。') &&
            !document.querySelector('[data-testid="btn-abort-stream"]'),
          15000,
          'Slice 2 bad-memory turn completion',
        );
        await window.__ubE2e.sleep(300);
        const stageText = document.querySelector('[data-testid="theater-stage"]')?.innerText || '';

        await window.__ubE2e.openPanel('memory');
        const pendingItem = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="memory-pending-item"]'),
          8000,
          'memory pending item',
        );
        return {
          markerLeaked: stageText.includes('<UB_MEMORY_V1>'),
          pendingText: pendingItem.textContent.trim(),
        };
      })()`);

      assert.equal(pendingCheck.markerLeaked, false, 'Raw <UB_MEMORY_V1> protocol marker leaked into visible prose');
      assert.match(pendingCheck.pendingText, /待补记/, `Expected pending memory item, got: ${pendingCheck.pendingText}`);

      // 5b. Click Preview Repair -> must NOT call server yet -> click Confirm -> repairs pending to 铜钥匙 → 阿宁
      const chatHitsBeforePreview = telemetry.chatHits;
      const previewInfo = await cdp.evalJs(`(async () => {
        const prevBtn = document.querySelector('[data-testid="btn-preview-memory-repair"]');
        prevBtn.scrollIntoView({ block: 'center' });
        prevBtn.click();
        const box = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="memory-repair-preview"]'),
          5000,
          'memory repair preview box',
        );
        return box.textContent.trim();
      })()`);
      assert.equal(telemetry.chatHits, chatHitsBeforePreview, 'Previewing memory repair must NOT send network request');
      assert.ok(previewInfo.includes('10.0.2.2'), `Repair preview missing endpoint URL: ${previewInfo}`);

      const repairedFact = await cdp.evalJs(`(async () => {
        const confirmBtn = document.querySelector('[data-testid="btn-confirm-memory-repair"]');
        confirmBtn.scrollIntoView({ block: 'center' });
        confirmBtn.click();
        const factEl = await window.__ubE2e.waitFor(
          () => {
            if (document.querySelectorAll('[data-testid="memory-pending-item"]').length !== 0) return null;
            return Array.from(document.querySelectorAll('[data-testid="memory-fact-item"]'))
              .find((el) => el.textContent?.includes('铜钥匙') && el.textContent?.includes('阿宁'));
          },
          12000,
          'pending cleared & repaired memory fact 铜钥匙 -> 阿宁',
        );
        const remainingPending = document.querySelectorAll('[data-testid="memory-pending-item"]').length;
        // Close drawer
        await window.__ubE2e.closeSheet();
        await window.__ubE2e.sleep(250);
        return { factText: factEl.textContent.trim(), remainingPending };
      })()`);
      assert.equal(repairedFact.remainingPending, 0, 'Pending item did not close after verified repair');
      assert.ok(repairedFact.factText.includes('铜钥匙'), `Unexpected fact text: ${repairedFact.factText}`);

      // 5c. Non-destructive local branch fork (ZERO model calls) & verify 2-node branch tree
      const chatHitsBeforeFork = telemetry.chatHits;
      const forkInfo = await cdp.evalJs(`(async () => {
        await window.__ubE2e.tap('btn-turn-more', -1);
        await window.__ubE2e.tap('btn-fork-turn');
        await window.__ubE2e.waitFor(
          () => document.querySelector('.ub-theater-title')?.textContent?.includes('分支'),
          8000,
          'switch to local branch',
        );
        await window.__ubE2e.tap('btn-open-branches');
        await window.__ubE2e.waitFor(
          () => document.querySelectorAll('[data-testid="branch-tree-node"]').length >= 2,
          8000,
          '2 branch tree nodes after fork',
        );
        const nodes = Array.from(document.querySelectorAll('[data-testid="branch-tree-node"]'))
          .map((n) => n.textContent.trim());
        await window.__ubE2e.changePanel('memory');
        await window.__ubE2e.ready('memory-fact-item');
        const factCountInChild = document.querySelectorAll('[data-testid="memory-fact-item"]').length;
        return { nodes, factCountInChild };
      })()`);
      assert.equal(telemetry.chatHits, chatHitsBeforeFork, 'Local branch fork must NOT call any model');
      assert.ok(forkInfo.nodes.length >= 2, `Expected >= 2 branch tree nodes, got ${forkInfo.nodes.length}`);
      assert.ok(forkInfo.factCountInChild >= 1, 'Child branch did not inherit memory facts up to fork point');

      captureAndroidScreen('05-slice2-branch-memory.png');

      return `pending->repaired(铜钥匙→阿宁), branchTree=${forkInfo.nodes.length} nodes, zeroModelFork=OK`;
    });

    // -----------------------------------------------------------------------
    // Case 6: Slices 3/4/5 — Locked Cast Dossier, Inline Fate Dice, Zero-OOC Native Cinema Shot & YueJing Package Import
    // -----------------------------------------------------------------------
    await runCase('6. Slices 3/4/5: Cast Lock, Inline Fate Dice, Native Cinema Shot & YueJing Open Import', async () => {
      // Currently drawer is open from Case 5c on the child branch -> enable Fate Dice & add locked Cast Dossier
      const slice34Check = await cdp.evalJs(`(async () => {
        await window.__ubE2e.changePanel('mode');
        const fateToggle = document.querySelector('[data-testid="toggle-fate-dice"] input[type="checkbox"]');
        if (!fateToggle) throw new Error('toggle-fate-dice checkbox not found');
        fateToggle.scrollIntoView({ block: 'center' });
        if (!fateToggle.checked) fateToggle.click();
        await window.__ubE2e.sleep(150);

        await window.__ubE2e.changePanel('cast');
        await window.__ubE2e.tap('btn-new-cast');
        await window.__ubE2e.fill('input-cast-name', '沈青崖');
        await window.__ubE2e.fill('input-cast-role', '渡口提灯人');
        await window.__ubE2e.tap('cast-tab-appearance');
        await window.__ubE2e.fill('input-cast-hair', '乌黑高马尾');
        await window.__ubE2e.fill('input-cast-outfit', '藏青粗布长衫');
        await window.__ubE2e.tap('btn-add-cast');

        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="cast-dossier-item"]')?.textContent?.includes('沈青崖'),
          8000,
          'cast dossier 沈青崖 added',
        );

        // Close drawer & send a non-trivial action -> verifies single-request inline Fate Dice + Cast Lock
        await window.__ubE2e.closeSheet();
        await window.__ubE2e.sleep(250);

        const composer = document.querySelector('[data-testid="input-theater-action"]');
        window.__ubE2e.setReactValue(composer, '冒雨冲向渡口拦截乌篷船');
        await window.__ubE2e.sleep(150);
        document.querySelector('[data-testid="btn-send-action"]').click();

        const fateBadge = await window.__ubE2e.waitFor(
          () =>
            !document.querySelector('[data-testid="btn-abort-stream"]')
              ? document.querySelector('[data-testid="fate-outcome-badge"]')
              : null,
          15000,
          'fate outcome badge after turn',
        );

        // Trigger Zero-OOC Film Director Shot -> real Java UnboundBridge POST /v1/images/generations -> Directory.Data
        await window.__ubE2e.tap('btn-direct-shot', -1);
        await window.__ubE2e.tap('btn-shoot');

        const shotFig = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="turn-cinema-shot"] img')?.naturalWidth > 0
            && document.querySelector('[data-testid="turn-cinema-shot"] img'),
          45000,
          'inline turn-cinema-shot image',
        );
        return {
          fateBadgeText: fateBadge.textContent.trim(),
          shotImgSrcPrefix: (shotFig.getAttribute('src') || '').slice(0, 22),
        };
      })()`);

      assert.ok(slice34Check.fateBadgeText.length > 2, 'Fate outcome badge empty');
      assert.ok(telemetry.lastChatPrompt.includes('藏青粗布长衫'), 'Locked cast outfit missing from chat prompt');
      assert.ok(telemetry.lastChatPrompt.includes('命运因果单次合并判定'), 'Inline fate dice guidance missing from chat prompt');
      assert.ok(telemetry.imageHits >= 1, 'Host /v1/images/generations was not called by Java UnboundBridge');
      assert.ok(telemetry.lastImagePrompt.includes('沈青崖') && telemetry.lastImagePrompt.includes('藏青粗布长衫'), 'Director image prompt missing locked cast appearance/outfit');
      assert.ok(
        slice34Check.shotImgSrcPrefix.startsWith('blob:') ||
          slice34Check.shotImgSrcPrefix.startsWith('data:image/'),
        `Unexpected shot image src: ${slice34Check.shotImgSrcPrefix}`,
      );

      captureAndroidScreen('06-slice34-cinema-fate.png');

      // Slice 5: Import YueJing open package (`yuejing.production.v1`) in Settings
      const yjImportText = await cdp.evalJs(`(async () => {
        window.__ubE2e.clickTab('设置');
        await window.__ubE2e.tap('settings-archive');
        const input = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="input-import-archive"]'),
          8000,
          'open archive file input',
        );
        const yjJson = JSON.stringify({
          format: 'yuejing.production.v1',
          world: { format: 'yuejing.world.v1', worldPrompt: 'Android 12 阅境开放包实测守则' },
          cinema: { style: '电影纸墨光影' },
        });
        const file = new File([new TextEncoder().encode(yjJson)], 'yj-open.json', { type: 'application/json' });
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const resEl = await window.__ubE2e.waitFor(
          () => {
            const el = document.querySelector('[data-testid="archive-import-result"]');
            return el && el.textContent?.includes('yuejing.production.v1') ? el : null;
          },
          10000,
          'YueJing open package import notice',
        );
        return resEl.textContent.trim();
      })()`);

      assert.match(yjImportText, /yuejing\.production\.v1/, `Unexpected YueJing import notice: ${yjImportText}`);
      return `fate=${slice34Check.fateBadgeText}, imageHits=${telemetry.imageHits}, yjImport=OK`;
    });

    // -----------------------------------------------------------------------
    // Case 7: M3 — Reader In-Book Search, Deduplicated Bookmarks & SillyTavern Theme Import
    // -----------------------------------------------------------------------
    await runCase('7. M3: Reader In-Book Search, Deduplicated Bookmarks & ST Theme Import', async () => {
      // 7a. Import SillyTavern theme JSON in Settings (we are already on Settings from Case 6)
      const themeResult = await cdp.evalJs(`(async () => {
        await window.__ubE2e.tap('settings-back');
        await window.__ubE2e.tap('settings-appearance');
        const input = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="input-import-theme"]'),
          8000,
          'theme import file input',
        );
        const stJson = JSON.stringify({
          name: '安卓酒馆暖纸',
          main_text_color: '#1F1D1A',
          quote_text_color: '#A64B3A',
          chat_tint_color: '#F4F3EE',
          custom_css: '/* android12-st-theme */',
        });
        const file = new File([new TextEncoder().encode(stJson)], 'st-paper.json', { type: 'application/json' });
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        const notice = await window.__ubE2e.waitFor(
          () => {
            const el = document.querySelector('[data-testid="theme-import-result"]');
            return el && el.textContent?.includes('安卓酒馆暖纸') ? el : null;
          },
          8000,
          'ST theme import notice',
        );
        return notice.textContent.trim();
      })()`);
      assert.match(themeResult, /安卓酒馆暖纸/, `Unexpected ST theme import notice: ${themeResult}`);

      // 7b. Open TXT book on Bookshelf -> add deduplicated bookmark + in-book search -> jump -> return!
      const readerM3 = await cdp.evalJs(`(async () => {
        window.__ubE2e.clickTab('书架');
        await window.__ubE2e.waitFor(
          () => document.querySelectorAll('[data-testid="book-card"]').length >= 2,
          8000,
          'bookshelf cards',
        );
        const txtCard = Array.from(document.querySelectorAll('[data-testid="book-card"]'))
          .find((el) => el.textContent?.includes('青石夜录'));
        if (!txtCard) throw new Error('TXT book card 青石夜录 not found');
        txtCard.querySelector('[data-testid="btn-open-book"]').click();

        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="txt-reader-content"]'),
          8000,
          'TXT reader content',
        );
        document.querySelector('[data-testid="btn-toggle-reader-hud"]').click();
        await window.__ubE2e.sleep(250);
        document.querySelector('[data-testid="btn-toggle-toc"]').click();
        await window.__ubE2e.sleep(250);

        // Bookmarks add & dedup
        document.querySelector('[data-testid="reader-tab-bookmarks"]').click();
        await window.__ubE2e.sleep(200);
        document.querySelector('[data-testid="btn-add-bookmark"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelectorAll('[data-testid="bookmark-item"]').length === 1,
          5000,
          'first bookmark added',
        );
        document.querySelector('[data-testid="btn-add-bookmark"]').click();
        await window.__ubE2e.sleep(300);
        const bmCountAfterDup = document.querySelectorAll('[data-testid="bookmark-item"]').length;

        // In-book search for "风声渐急" (in Chapter 2) -> click hit -> jump to Chapter 2
        document.querySelector('[data-testid="reader-tab-search"]').click();
        await window.__ubE2e.sleep(200);
        const searchInput = document.querySelector('[data-testid="input-book-search"]');
        window.__ubE2e.setReactValue(searchInput, '风声渐急');
        await window.__ubE2e.sleep(100);
        document.querySelector('[data-testid="btn-submit-book-search"]').click();
        const hitBtn = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="book-search-hit"]'),
          5000,
          'book search hit',
        );
        const hitText = hitBtn.textContent.trim();
        hitBtn.click();
        await window.__ubE2e.sleep(400);
        const footerAfterJump = document.querySelector('[data-testid="reader-footer-bar"]')?.textContent?.trim() || '';

        // Open HUD & click 回到搜索前 -> returns to Chapter 1
        document.querySelector('[data-testid="btn-toggle-reader-hud"]').click();
        const retBtn = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="btn-return-from-search"]'),
          5000,
          'return from search button',
        );
        retBtn.click();
        await window.__ubE2e.sleep(400);
        const footerAfterReturn = document.querySelector('[data-testid="reader-footer-bar"]')?.textContent?.trim() || '';

        return { bmCountAfterDup, hitText, footerAfterJump, footerAfterReturn };
      })()`);

      assert.equal(readerM3.bmCountAfterDup, 1, `Bookmark dedup failed: count=${readerM3.bmCountAfterDup}`);
      assert.ok(readerM3.footerAfterJump.includes('第二章'), `Did not jump to Chapter 2: ${readerM3.footerAfterJump}`);
      assert.ok(readerM3.footerAfterReturn.includes('第一章'), `Did not return to Chapter 1: ${readerM3.footerAfterReturn}`);
      return `stTheme=OK, bmDedup=1, searchJump=Ch2->ReturnCh1`;
    });

    // -----------------------------------------------------------------------
    // Case 8: M3 Deep Polish — Native Font Store, Auto-Read Pill, Tabbed Drawer & Group Speaker
    // -----------------------------------------------------------------------
    await runCase('8. M3 Deep Polish: Custom Font Store, Auto-Read Pill, Tabbed Drawer & Group Speaker', async () => {
      // 8a. Currently in TXT Reader (from Case 7b) -> open HUD -> Fonts panel -> import minimal TTF -> verify applied & reset + Auto-Read pill
      const readerPolish = await cdp.evalJs(`(async () => {
        document.querySelector('[data-testid="btn-toggle-reader-hud"]').click();
        await window.__ubE2e.sleep(250);
        document.querySelector('[data-testid="btn-open-typography"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="reader-fonts-panel"]'),
          5000,
          'reader fonts panel inside typography sheet',
        );
        const fontInput = document.querySelector('[data-testid="input-import-font"]');
        const ttfBytes = new Uint8Array([
          0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00,
          0x68, 0x65, 0x61, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1c,
        ]);
        const dt = new DataTransfer();
        dt.items.add(new File([ttfBytes], 'Android12_TestFont.ttf', { type: 'font/ttf' }));
        fontInput.files = dt.files;
        fontInput.dispatchEvent(new Event('change', { bubbles: true }));

        await window.__ubE2e.waitFor(
          () => document.querySelectorAll('[data-testid="user-font-item"]').length === 1,
          8000,
          'imported user font item',
        );
        const appliedFamily = await window.__ubE2e.waitFor(
          () => {
            const f = document.querySelector('article.ub-txt-article')?.getAttribute('data-custom-font') || '';
            return f.startsWith('ub_font_') ? f : null;
          },
          5000,
          'applied custom font attribute',
        );

        // Follow book font reset
        document.querySelector('[data-testid="btn-font-follow-book"]').click();
        await window.__ubE2e.waitFor(
          () => (document.querySelector('article.ub-txt-article')?.getAttribute('data-custom-font') || '') === '',
          5000,
          'font reset to follow book',
        );
        const resetFamily = document.querySelector('article.ub-txt-article')?.getAttribute('data-custom-font') || '';

        // Close typography sheet -> toggle HUD -> start Auto-Read pill -> stop
        document.querySelector('[data-testid="btn-close-typography-sheet"]').click();
        await window.__ubE2e.sleep(150);
        document.querySelector('[data-testid="btn-toggle-reader-hud"]').click();
        await window.__ubE2e.sleep(200);
        document.querySelector('[data-testid="btn-reader-autoread"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="reader-autoread-pill"]'),
          5000,
          'auto-read floating pill',
        );
        const pillVisible = Boolean(document.querySelector('[data-testid="reader-autoread-pill"]'));
        document.querySelector('[data-testid="btn-autoread-stop"]').click();
        await window.__ubE2e.sleep(150);

        // Return to Bookshelf
        document.querySelector('[aria-label="返回书架"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="book-reading-ribbon"]'),
          5000,
          'bookshelf hardcover reading ribbon',
        );
        return { appliedFamily, resetFamily, pillVisible };
      })()`);

      assert.ok(readerPolish.appliedFamily.startsWith('ub_font_'), `Font not applied: ${readerPolish.appliedFamily}`);
      assert.equal(readerPolish.resetFamily, '', `Font reset failed: ${readerPolish.resetFamily}`);
      assert.equal(readerPolish.pillVisible, true, 'Auto-read pill did not appear');

      // 8b. Go to Theater -> verify Group Speaker Strip (沈青崖 exists from Case 6), cycle speaker, tabbed drawer & inline localVar add
      const theaterPolish = await cdp.evalJs(`(async () => {
        window.__ubE2e.clickTab('剧场');
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="group-speaker-strip"]'),
          8000,
          'group speaker strip',
        );
        document.querySelector('[data-testid="btn-cycle-speaker"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="speaker-chip"].is-active')?.textContent?.includes('沈青崖'),
          5000,
          'speaker selection committed to native storage',
        );
        const activeChipText = document.querySelector('[data-testid="speaker-chip"].is-active')?.textContent?.trim() || '';

        // Open Theater Drawer -> test Tab filtering & live variable add
        await window.__ubE2e.tap('btn-open-theater-drawer');
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="drawer-tab-session"]'),
          5000,
          'drawer tab session',
        );
        document.querySelector('[data-testid="drawer-tab-session"]').click();
        await window.__ubE2e.sleep(150);
        const castHiddenOnSessionTab = !document.querySelector('[data-testid="cast-dossier-section"]');

        const keyIn = document.querySelector('[data-testid="input-var-key"]');
        const valIn = document.querySelector('[data-testid="input-var-val"]');
        keyIn.scrollIntoView({ block: 'center' });
        window.__ubE2e.setReactValue(keyIn, 'emu_scene');
        window.__ubE2e.setReactValue(valIn, '夜雨渡口');
        await window.__ubE2e.sleep(100);
        document.querySelector('[data-testid="btn-add-var"]').click();
        await window.__ubE2e.waitFor(
          () => Array.from(document.querySelectorAll('[data-testid="session-var-pill"]'))
            .some((el) => el.textContent?.includes('emu_scene=夜雨渡口')),
          5000,
          'added live var emu_scene=夜雨渡口',
        );

        // Close drawer to capture clean screenshot of Theater with Group Speaker Strip!
        await window.__ubE2e.closeSheet();
        await window.__ubE2e.sleep(250);
        return { activeChipText, castHiddenOnSessionTab };
      })()`);

      assert.ok(theaterPolish.activeChipText.includes('沈青崖'), `Cycle speaker did not select 沈青崖: ${theaterPolish.activeChipText}`);
      assert.equal(theaterPolish.castHiddenOnSessionTab, true, 'Drawer tab filtering did not hide cast section on session tab');

      captureAndroidScreen('07-m3-polish-theater.png');
      return `font=OK, autoReadPill=OK, speaker=${theaterPolish.activeChipText}, drawerTabs=OK, liveVar=OK`;
    });

    // -----------------------------------------------------------------------
    // Case 9: YueJing 95% Parity — Celestial 3-Palette, Hand-Fan Deck, Regex Tracer, DataBank & Request Log
    // -----------------------------------------------------------------------
    await runCase('9. YueJing 95% Parity: 3-Palette Celestial UI, Hand-Fan Deck, Regex Tracer, DataBank & Request Log', async () => {
      // 9a. Open Hand-Fan Character Deck on Theater -> capture 08-character-deck.png -> close
      const deckOk = await cdp.evalJs(`(async () => {
        const deckBtn = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="btn-open-character-deck"]'),
          5000,
          'open character deck button',
        );
        deckBtn.click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="character-deck-overlay"]'),
          5000,
          'character deck overlay',
        );
        await window.__ubE2e.sleep(250);
        return document.querySelector('[data-testid="deck-focused-detail"]')?.textContent?.includes('沈青崖') ?? false;
      })()`);
      assert.equal(deckOk, true, 'Hand-Fan Character Deck did not display 沈青崖');
      captureAndroidScreen('08-character-deck.png');

      // 9b. Close Deck -> verify Request Log & DataBank & Recap in Drawer -> Regex Tracer in Tavern -> Ink Night Bookshelf
      const paritySummary = await cdp.evalJs(`(async () => {
        document.querySelector('[data-testid="btn-close-deck"]').click();
        await window.__ubE2e.sleep(150);

        await window.__ubE2e.openPanel('logs');
        await window.__ubE2e.ready('request-log-section');
        const reqLogCount = document.querySelectorAll('[data-testid="request-log-item"]').length;
        await window.__ubE2e.changePanel('bank');
        const dbTitle = await window.__ubE2e.ready('input-databank-title');
        const dbContent = document.querySelector('[data-testid="input-databank-content"]');
        dbTitle.scrollIntoView({ block: 'center' });
        window.__ubE2e.setReactValue(dbTitle, '安卓资料库测试');
        window.__ubE2e.setReactValue(dbContent, '渡口夜雨规矩：提灯问路不拔刀。');
        await window.__ubE2e.sleep(100);
        document.querySelector('[data-testid="btn-add-databank"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelectorAll('[data-testid="databank-item"]').length >= 1,
          5000,
          'databank item added',
        );

        await window.__ubE2e.closeSheet();
        await window.__ubE2e.sleep(200);

        // Tavern Hub Regex Tracer
        window.__ubE2e.clickTab('工坊');
        await window.__ubE2e.tap('workshop-regex');
        await window.__ubE2e.tap('new-regex');
        const rxName = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="input-regex-name"]'),
          6000,
          'regex name input',
        );
        rxName.scrollIntoView({ block: 'center' });
        window.__ubE2e.setReactValue(rxName, '清标签');
        window.__ubE2e.setReactValue(document.querySelector('[data-testid="input-regex-find"]'), '/\\\\[测\\\\]/g');
        await window.__ubE2e.tap('btn-add-regex');
        await window.__ubE2e.waitFor(
          () => window.__ubE2e.all('tavern-regex-item').some((row) => row.textContent.includes('清标签')),
          10000,
          'SQLite rule visible after workspace refresh',
        );
        await window.__ubE2e.tap('open-trace');
        await window.__ubE2e.fill('input-regex-test-sample', '[测]夜雨微凉');
        await window.__ubE2e.tap('btn-run-regex-trace');
        const traceEl = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="regex-trace-result"]'),
          5000,
          'regex trace result',
        );
        const traceText = traceEl.textContent.trim();

        // Switch to Bookshelf & switch to 墨夜 (ink-night) palette to inspect dark Celestial Folio UI!
        window.__ubE2e.clickTab('书架');
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="hero-book-card"]'),
          6000,
          'bookshelf hero card',
        );
        const themeBtn = document.querySelector('[data-testid="btn-quick-theme-toggle"]');
        // paper -> clear -> ink-night
        themeBtn.click();
        await window.__ubE2e.sleep(150);
        themeBtn.click();
        await window.__ubE2e.sleep(500);
        const activeTheme = document.documentElement.getAttribute('data-theme');
        return { reqLogCount, traceText, activeTheme };
      })()`);

      assert.ok(paritySummary.reqLogCount >= 1, `Expected >= 1 request log item, got ${paritySummary.reqLogCount}`);
      assert.ok(paritySummary.traceText.includes('最终结果：夜雨微凉'), `Regex tracer mismatch: ${paritySummary.traceText}`);
      assert.ok(paritySummary.traceText.includes('[命中] 清标签'), `Missing trace step: ${paritySummary.traceText}`);
      assert.equal(paritySummary.activeTheme, 'ink-night', `Expected ink-night theme, got ${paritySummary.activeTheme}`);

      captureAndroidScreen('09-ink-night-bookshelf.png');
      return `deck=OK, reqLogs=${paritySummary.reqLogCount}, dataBank=OK, regexTracer=OK, theme=${paritySummary.activeTheme}`;
    });

    // -----------------------------------------------------------------------
    // Case 10: Stage 1 Visual & Reader Polish (Deduplication, Single Header, Independent Paper Themes, Live Preview & TXT Encoding Sheet)
    // -----------------------------------------------------------------------
    await runCase('10. Stage 1 Polish: Single Header, Deduplicated Shelf, Independent Reader Paper Themes & Encoding Sheet', async () => {
      const stage1Shelf = await cdp.evalJs(`(async () => {
        // Switch ink-night -> paper (柔雾) to inspect light shelf too
        const themeBtn = document.querySelector('[data-testid="btn-quick-theme-toggle"]');
        themeBtn.click();
        await window.__ubE2e.sleep(500);
        const lightTheme = document.documentElement.getAttribute('data-theme');
        const topbarCount = document.querySelectorAll('.ub-topbar').length;
        const brandMarkCount = document.querySelectorAll('.ub-brand-mark').length;
        const bookCardCount = document.querySelectorAll('[data-testid="book-card"]').length;
        const nakedRemoveBtns = Array.from(document.querySelectorAll('button')).filter(
          (b) => b.textContent?.trim() === '移除',
        ).length;
        const shellScrollTop = document.querySelector('.ub-shell')?.scrollTop ?? -1;
        const mainScrollTop = document.querySelector('.ub-main')?.scrollTop ?? -1;
        const noHorizontalOverflow =
          document.documentElement.scrollWidth <= document.documentElement.clientWidth;
        return {
          lightTheme,
          topbarCount,
          brandMarkCount,
          bookCardCount,
          nakedRemoveBtns,
          shellScrollTop,
          mainScrollTop,
          noHorizontalOverflow,
        };
      })()`);

      assert.equal(stage1Shelf.lightTheme, 'paper', `Expected paper theme, got ${stage1Shelf.lightTheme}`);
      assert.equal(stage1Shelf.topbarCount, 0, 'Legacy duplicate .ub-topbar must be removed');
      assert.equal(stage1Shelf.brandMarkCount, 1, `Expected exactly 1 brand mark, got ${stage1Shelf.brandMarkCount}`);
      assert.equal(stage1Shelf.bookCardCount, 2, `Expected strictly 2 deduplicated book-cards, got ${stage1Shelf.bookCardCount}`);
      assert.equal(stage1Shelf.nakedRemoveBtns, 0, 'Bookshelf rows must not expose naked 移除 buttons');
      assert.equal(stage1Shelf.shellScrollTop, 0, `Shell scrollTop drifted: ${stage1Shelf.shellScrollTop}`);
      assert.equal(stage1Shelf.mainScrollTop, 0, `Main tab scrollTop was not reset on tab switch: ${stage1Shelf.mainScrollTop}`);
      assert.equal(stage1Shelf.noHorizontalOverflow, true, 'Horizontal overflow detected on Android 12 Bookshelf');
      captureAndroidScreen('10a-stage1-paper-bookshelf.png');

      // Open TXT book -> open Typography sheet -> verify live preview & switch to independent Night paper theme -> capture screenshot -> open TXT encoding sheet -> return to shelf & assert App theme stays paper
      const readerStage1 = await cdp.evalJs(`(async () => {
        const cards = Array.from(document.querySelectorAll('[data-testid="book-card"]'));
        const txtCard = cards.find((c) => !c.textContent.includes('雾中旧录')) || cards[0];
        txtCard.querySelector('[data-testid="btn-open-book"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="txt-reader-content"]'),
          6000,
          'TXT reader opened for stage 1 check',
        );
        document.querySelector('[data-testid="btn-toggle-reader-hud"]').click();
        await window.__ubE2e.sleep(200);
        document.querySelector('[data-testid="btn-open-typography"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="reader-typography-preview"]'),
          5000,
          'reader typography preview card',
        );
        const sage = document.querySelector('[data-testid="reader-paper-theme-sage"]');
        const preview = document.querySelector('[data-testid="reader-typography-preview"]');
        const swatch = sage.querySelector('.ub-rd-theme-swatch');
        sage.click();
        await window.__ubE2e.waitFor(
          () => sage.getAttribute('aria-checked') === 'true' &&
            preview.textContent.includes('松绿') &&
            getComputedStyle(preview).backgroundColor === getComputedStyle(swatch).backgroundColor,
          5000, 'sage swatch and typography preview',
        );
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const sageAttr = document.querySelector('[data-testid="book-reader-view"]')?.getAttribute('data-reader-theme');
        return { sageAttr };
      })()`);
      assert.equal(readerStage1.sageAttr, 'sage', `Expected sage reader theme, got ${readerStage1.sageAttr}`);
      // Android may present the previous frame after the DOM has changed. Poll
      // only the real screenshot. Never repeat the tap or alter the paper.
      const paintDeadline = Date.now() + 5000;
      let sagePreview = false;
      let frames = 0;
      do {
        const file = captureAndroidScreen('10b-stage1-reader-typography-sage.png');
        const png = fs.readFileSync(file).toString('base64');
        frames++;
        sagePreview = await cdp.evalJs(`(${checkReaderPaint.toString()})(${JSON.stringify(png)})`);
      } while (!sagePreview && Date.now() < paintDeadline);
      assert.ok(sagePreview, 'Captured reader preview still shows the previous paper');

      const readerEndCheck = await cdp.evalJs(`(async () => {
        document.querySelector('[data-testid="reader-paper-theme-night"]').click();
        await window.__ubE2e.sleep(200);
        const nightAttr = document.querySelector('[data-testid="book-reader-view"]')?.getAttribute('data-reader-theme');
        document.querySelector('[data-testid="btn-close-typography-sheet"]').click();
        await window.__ubE2e.sleep(150);

        document.querySelector('[data-testid="btn-toggle-reader-hud"]').click();
        await window.__ubE2e.sleep(150);
        document.querySelector('[data-testid="btn-open-encoding"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="txt-encoding-preview"]'),
          5000,
          'TXT encoding sheet preview',
        );
        const encodingPreviewLen = (
          document.querySelector('[data-testid="txt-encoding-preview"]')?.textContent || ''
        ).trim().length;
        document.querySelector('[data-testid="btn-close-encoding-sheet"]').click();
        await window.__ubE2e.sleep(150);

        document.querySelector('[aria-label="返回书架"]').click();
        await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="bookshelf-count"]'),
          5000,
          'returned to bookshelf',
        );
        const appThemeAfterExit = document.documentElement.getAttribute('data-theme');
        return { nightAttr, encodingPreviewLen, appThemeAfterExit };
      })()`);

      assert.equal(readerEndCheck.nightAttr, 'night', 'Reader night theme did not apply');
      assert.ok(readerEndCheck.encodingPreviewLen > 4, 'TXT encoding live preview was empty');
      assert.equal(
        readerEndCheck.appThemeAfterExit,
        'paper',
        `Reader theme leaked into App theme: got ${readerEndCheck.appThemeAfterExit}`,
      );
      return `singleHeader=OK, dedupBooks=2, readerThemes=sage+night, sageScreenshot=OK (frames=${frames}), appThemePreserved=paper`;
    });

    // -----------------------------------------------------------------------
    // Stage 2 must finish before checking the full WebView exception list.
    await runStage2Native({ cdp, runCase, telemetry, captureAndroidScreen });

    await runStage3Native({cdp,runCase,telemetry,captureAndroidScreen,adbPath,serial,shotsDir});

    await runLargeBooks({cdp,runCase,captureAndroidScreen,shotsDir,adbPath,serial});
    await runStage4({cdp,runCase,captureAndroidScreen,shotsDir,lanBaseUrl,telemetry});

    // -----------------------------------------------------------------------
    // Case 21: Stage 5A Visual Foundation, Offline Noto Serif SC, Sliding Dock & Native Haptics/Foley
    // -----------------------------------------------------------------------
    await runCase('21. Stage 5A: Zero Celestial Clutter, Offline Noto Serif SC, Sliding Dock & Native Haptics/Foley', async () => {
      const s5a = await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitFor = async (fn, ms = 5000, label = 'condition') => {
          const end = Date.now() + ms;
          while (Date.now() < end) {
            const val = fn();
            if (val) return val;
            await sleep(50);
          }
          throw new Error('Timed out waiting for ' + label);
        };
        document.querySelector('[data-testid="tab-bookshelf"]')?.click();
        await sleep(340);
        const celestialCount = document.querySelectorAll('.ub-celestial-backdrop').length;
        const placeholderJargon = (document.body.textContent || '').includes('文字占位');
        await document.fonts.ready;
        const serifVar = getComputedStyle(document.documentElement)
          .getPropertyValue('--ub-font-serif')
          .trim();
        const dockPill = await waitFor(
          () => document.querySelector('[data-testid="mobile-dock-pill"]'),
          5000,
          'mobile-dock-pill',
        );
        const dockStartX = dockPill.getBoundingClientRect().x;

        document.querySelector('[data-testid="tab-settings"]')?.click();
        await sleep(340);
        const dockEndX = dockPill.getBoundingClientRect().x;
        const oldSloganCount = document.querySelectorAll('.pref-paper').length;
        return { celestialCount, placeholderJargon, serifVar, dockStartX, dockEndX, oldSloganCount };
      })()`);

      assert.equal(s5a.celestialCount, 0, 'Celestial backdrop clutter must be completely removed');
      assert.equal(s5a.placeholderJargon, false, 'Developer jargon 文字占位 must not appear');
      assert.ok(s5a.serifVar.includes('Noto Serif SC Variable'), `Missing offline Noto Serif SC in --ub-font-serif: ${s5a.serifVar}`);
      assert.ok(s5a.dockEndX > s5a.dockStartX + 120, `Mobile sliding dock pill did not glide: ${s5a.dockStartX} -> ${s5a.dockEndX}`);
      assert.equal(s5a.oldSloganCount, 0, 'Old AI slogan banner .pref-paper must be removed');

      // Open Appearance -> switch to paper (柔雾) -> exercise Haptics, Foley preview & Reduced Motion -> capture Android screenshots
      const paperChecks = await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitFor = async (fn, ms = 5000, label = 'condition') => {
          const end = Date.now() + ms;
          while (Date.now() < end) {
            const val = fn();
            if (val) return val;
            await sleep(50);
          }
          throw new Error('Timed out waiting for ' + label);
        };
        const backBtn = document.querySelector('[data-testid="settings-back"]');
        if (backBtn && backBtn.getClientRects().length) {
          backBtn.click();
          await sleep(160);
        }
        document.querySelector('[data-testid="settings-appearance"]')?.click();
        await waitFor(() => document.querySelector('[data-testid="switch-haptics"]'), 5000, 'feedback switches');
        document.querySelector('[data-testid="btn-theme-paper"]')?.click();
        await sleep(260);

        document.querySelector('[data-testid="btn-preview-foley"]')?.click();
        const hapticsBtn = document.querySelector('[data-testid="switch-haptics"]');
        const soundBtn = document.querySelector('[data-testid="switch-sound"]');
        const motionBtn = document.querySelector('[data-testid="switch-reduced-motion"]');
        motionBtn?.click();
        await sleep(120);
        const reducedAttr = document.documentElement.getAttribute('data-reduced-motion');
        motionBtn?.click();
        await sleep(160);
        return {
          haptics: hapticsBtn?.getAttribute('aria-checked'),
          sound: soundBtn?.getAttribute('aria-checked'),
          reducedAttr,
          theme: document.documentElement.getAttribute('data-theme'),
        };
      })()`);

      assert.equal(paperChecks.haptics, 'true', 'Haptics switch default should be true');
      assert.equal(paperChecks.sound, 'true', 'Foley sound switch default should be true');
      assert.equal(paperChecks.reducedAttr, 'true', 'Reduced motion switch did not set data-reduced-motion');
      assert.equal(paperChecks.theme, 'paper', 'Expected paper theme');

      captureAndroidScreen('21a-stage5a-paper-settings.png');

      await cdp.evalJs(`(async () => {
        document.querySelector('[data-testid="btn-theme-ink"]')?.click();
        await new Promise((r) => setTimeout(r, 280));
      })()`);
      captureAndroidScreen('21b-stage5a-ink-settings.png');

      await cdp.evalJs(`(async () => {
        document.querySelector('[data-testid="btn-theme-paper"]')?.click();
        await new Promise((r) => setTimeout(r, 160));
        document.querySelector('[data-testid="tab-bookshelf"]')?.click();
        await new Promise((r) => setTimeout(r, 340));
      })()`);
      captureAndroidScreen('21c-stage5a-paper-bookshelf.png');

      return `celestial=0, serif=NotoSerifSC, dockSlide=${Math.round(s5a.dockStartX)}->${Math.round(s5a.dockEndX)}, haptics+foley+reducedMotion=OK`;
    });

    // -----------------------------------------------------------------------
    // Case 22: Stage 5B Fine-Press Bookshelf, Hardcover Artwork, Custom Cover & Reader Refinements
    // -----------------------------------------------------------------------
    await runCase('22. Stage 5B: Fine-Press Hardcover, Un-nested Wall, Custom Cover & Refined Reader', async () => {
      // 1. Verify anti-template visual rules on bookshelf (paper & ink-night)
      const shelfCheck = await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        document.querySelector('[data-testid="tab-bookshelf"]')?.click();
        await sleep(300);
        const stitches = document.querySelectorAll('.ub-cover-stitches').length;
        const cartouche = document.querySelectorAll('.ub-cover-cartouche').length;
        const moon = document.querySelectorAll('.ub-armillary-moon').length;
        const oldStage = document.querySelectorAll('.ub-wall-cover-stage').length;
        const ribbonCount = document.querySelectorAll('[data-testid="book-reading-ribbon"]').length;
        const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
        const bodyText = document.body.textContent || '';
        const hasBannedCopy =
          bodyText.includes('案头正读') ||
          bodyText.includes('文字占位') ||
          bodyText.includes('继续展卷');
        return { stitches, cartouche, moon, oldStage, ribbonCount, noOverflow, hasBannedCopy };
      })()`);

      assert.equal(shelfCheck.stitches, 0, 'Cartoon notebook stitches must be removed');
      assert.equal(shelfCheck.cartouche, 0, 'White glyph cartouche sticker must be removed');
      assert.equal(shelfCheck.moon, 0, 'Floating moon must be removed from bookshelf');
      assert.equal(shelfCheck.oldStage, 0, 'Double-nested wall cover stage must be removed');
      assert.ok(shelfCheck.ribbonCount >= 1, 'Reading desk hardcover should show vermilion bookmark ribbon');
      assert.equal(shelfCheck.noOverflow, true, 'Android 12 bookshelf must have zero horizontal overflow');
      assert.equal(shelfCheck.hasBannedCopy, false, 'Banned legacy template labels still present on bookshelf');

      captureAndroidScreen('22a-stage5b-paper-bookshelf.png');

      // Switch to ink-night via compact header inkdrop button and capture
      await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const btn = document.querySelector('[data-testid="btn-quick-theme-toggle"]');
        btn?.click();
        await sleep(160);
        btn?.click();
        await sleep(300);
      })()`);
      captureAndroidScreen('22b-stage5b-ink-bookshelf.png');

      // Switch back to paper, open Book Detail Sheet -> replace cover -> verify -> restore hardcover
      const detailResult = await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitFor = async (fn, ms = 6000, label = 'cond') => {
          const end = Date.now() + ms;
          while (Date.now() < end) {
            const v = fn();
            if (v) return v;
            await sleep(50);
          }
          throw new Error('Timed out waiting for ' + label);
        };
        const btn = document.querySelector('[data-testid="btn-quick-theme-toggle"]');
        btn?.click();
        await sleep(260);

        const moreBtn = await waitFor(
          () => document.querySelector('[data-testid^="btn-book-more-"]'),
          5000,
          'book more button',
        );
        moreBtn.click();
        const detailMenu = await waitFor(
          () => document.querySelector('[data-testid="menu-book-details"]'),
          5000,
          'menu-book-details',
        );
        detailMenu.click();
        const sheet = await waitFor(
          () => document.querySelector('[data-testid="book-detail-sheet"]'),
          5000,
          'book-detail-sheet',
        );

        // Inject a genuinely valid solid-color PNG into input-book-cover via DataTransfer
        const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        const file = new File([bytes], 'custom-cover.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = sheet.querySelector('[data-testid="input-book-cover"]');
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));

        await waitFor(
          () => (document.querySelector('[data-testid="book-cover-notice"]')?.textContent || '').includes('已更新自定义封面'),
          8000,
          'custom cover updated notice',
        );
        const imgEl = await waitFor(
          () => {
            const el = sheet.querySelector('[data-testid="book-cover-img"]');
            return el && el.complete && el.naturalWidth > 0 ? el : null;
          },
          6000,
          'decoded custom cover img',
        );
        const imgPresent = Boolean(imgEl && imgEl.naturalWidth > 0);
        return { imgPresent };
      })()`);
      assert.equal(detailResult.imgPresent, true, 'Custom cover image did not render in Book Detail Sheet');
      captureAndroidScreen('22c-stage5b-book-detail-cover.png');

      // Restore cover, close detail sheet, enter reader, verify TOC sliding pill & capture HUD
      const readerResult = await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitFor = async (fn, ms = 6000, label = 'cond') => {
          const end = Date.now() + ms;
          while (Date.now() < end) {
            const v = fn();
            if (v) return v;
            await sleep(50);
          }
          throw new Error('Timed out waiting for ' + label);
        };
        document.querySelector('[data-testid="btn-restore-book-cover"]')?.click();
        await waitFor(
          () => (document.querySelector('[data-testid="book-cover-notice"]')?.textContent || '').includes('已恢复'),
          8000,
          'cover restored notice',
        );
        const closeBtn = Array.from(document.querySelectorAll('[data-testid="book-detail-sheet"] button')).find(
          (b) => b.textContent?.trim() === '关闭',
        );
        closeBtn?.click();
        await sleep(180);

        document.querySelector('[data-testid="btn-open-book"]')?.click();
        await waitFor(
          () => document.querySelector('[data-testid="book-reader-view"]'),
          6000,
          'reader opened',
        );
        await sleep(280);
        document.querySelector('[data-testid="btn-toggle-reader-hud"]')?.click();
        await sleep(320);
        const hudTopVisible = !document.querySelector('[data-testid="reader-hud-top"]')?.classList.contains('is-hidden');
        const hudBottomVisible = !document.querySelector('[data-testid="reader-hud-bottom"]')?.classList.contains('is-hidden');

        document.querySelector('[data-testid="btn-toggle-toc"]')?.click();
        const tocTabs = await waitFor(
          () => document.querySelector('.ub-toc-tabs[data-sliding-ready="true"]'),
          5000,
          'sliding TOC tabs',
        );
        const tocSliding = Boolean(tocTabs);
        const tocClose = Array.from(document.querySelectorAll('[data-testid="reader-toc"] button')).find(
          (b) => b.textContent?.trim() === '收起',
        );
        tocClose?.click();
        await sleep(180);
        document.querySelector('[data-testid="btn-toggle-reader-hud"]')?.click();
        await sleep(300);
        return { hudTopVisible, hudBottomVisible, tocSliding };
      })()`);

      assert.equal(readerResult.hudTopVisible, true, 'Reader HUD top not visible');
      assert.equal(readerResult.hudBottomVisible, true, 'Reader HUD bottom not visible');
      assert.equal(readerResult.tocSliding, true, 'TOC sliding indicator not ready');
      captureAndroidScreen('22d-stage5b-reader-hud.png');

      // Exit reader back to bookshelf so final state is clean
      await cdp.evalJs(`(async () => {
        document.querySelector('[aria-label="返回书架"]')?.click();
        await new Promise((r) => setTimeout(r, 280));
      })()`);

      return 'hardcover=OK, customCover+restore=OK, tocSlidingPill=OK, readerHud=OK';
    });

    // -----------------------------------------------------------------------
    // Case 23: Stage 5C Universal 3D Physical Fate Dice (WebGL 3D, GPU Cleanup & Reduced-Motion 2D Fallback)
    // -----------------------------------------------------------------------
    await runCase('23. Stage 5C: Universal 3D Physical Fate Dice, GPU Cleanup & Reduced-Motion 2D Fallback', async () => {
      // Navigate to Theater and ensure Fate Dice is enabled on the active session
      const paperRoll = await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitFor = async (fn, ms = 10000, label = 'cond') => {
          const end = Date.now() + ms;
          while (Date.now() < end) {
            const v = fn();
            if (v) return v;
            await sleep(60);
          }
          throw new Error('Timed out waiting for ' + label);
        };

        document.querySelector('[data-testid="tab-theater"]')?.click();
        await sleep(320);

        // Make sure fate dice is enabled on current session (no dependency on window.__ubE2e after reloads)
        if (!document.querySelector('[data-testid="btn-open-fate-dice"]')) {
          const drawerBtn = await waitFor(
            () => document.querySelector('[data-testid="btn-open-theater-drawer"]'),
            6000,
            'btn-open-theater-drawer',
          );
          drawerBtn.click();
          const modeTab = await waitFor(
            () => document.querySelector('[data-testid="drawer-tab-mode"]'),
            6000,
            'drawer-tab-mode',
          );
          modeTab.click();
          await waitFor(
            () => document.querySelector('[data-testid="toggle-fate-dice"]'),
            6000,
            'toggle-fate-dice',
          );
          const pureToggle = document.querySelector('[data-testid="toggle-pure-tavern"] input[type="checkbox"]');
          if (pureToggle && pureToggle.checked) {
            pureToggle.click();
            await sleep(180);
          }
          const fateToggle = document.querySelector('[data-testid="toggle-fate-dice"] input[type="checkbox"]');
          if (fateToggle && !fateToggle.checked) {
            fateToggle.click();
            await sleep(200);
          }
          const closeBtn = document.querySelector('[data-testid="btn-close-sheet"]');
          closeBtn?.click();
          await sleep(240);
        }

        const idleActive = window.__ubDiceMetrics?.activeContexts ?? 0;
        const trigger = await waitFor(
          () => document.querySelector('[data-testid="btn-open-fate-dice"]'),
          6000,
          'btn-open-fate-dice',
        );
        trigger.click();

        const stage = await waitFor(
          () => document.querySelector('[data-testid="fate-dice-stage"]'),
          6000,
          'fate-dice-stage open',
        );
        await sleep(360);
        const rendererKind = stage.getAttribute('data-dice-renderer');
        const activeDuringOpen = window.__ubDiceMetrics?.activeContexts ?? 0;

        const rollBtn = await waitFor(
          () => document.querySelector('[data-testid="btn-dice-roll"]'),
          5000,
          'btn-dice-roll',
        );
        rollBtn.click();

        await waitFor(
          () => document.querySelector('[data-testid="fate-dice-stage"]')?.getAttribute('data-dice-phase') === 'settled',
          8000,
          '3D dice physics settle',
        );
        await sleep(320);
        const verdictText = document.querySelector('[data-testid="fate-dice-verdict"]')?.textContent?.trim() || '';
        const faceNum = Number(stage.getAttribute('data-dice-face') || '0');
        const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
        return { idleActive, rendererKind, activeDuringOpen, verdictText, faceNum, noOverflow };
      })()`);

      assert.equal(paperRoll.idleActive, 0, 'WebGL dice context must be 0 when idle');
      if (paperRoll.rendererKind === 'webgl-3d') {
        assert.equal(paperRoll.activeDuringOpen, 1, 'Expected 1 active WebGL context while 3D dice open');
      }
      assert.ok(paperRoll.verdictText.length >= 4, `Missing causal verdict text: ${paperRoll.verdictText}`);
      assert.ok(paperRoll.faceNum >= 1 && paperRoll.faceNum <= 12, `Invalid settled face: ${paperRoll.faceNum}`);
      assert.equal(paperRoll.noOverflow, true, '3D Fate Dice caused horizontal overflow');
      captureAndroidScreen('23a-stage5c-paper-dice-3d.png');

      // Close stage -> confirm WebGL context released to 0 -> switch to ink-night & roll again
      const inkRoll = await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitFor = async (fn, ms = 10000, label = 'cond') => {
          const end = Date.now() + ms;
          while (Date.now() < end) {
            const v = fn();
            if (v) return v;
            await sleep(60);
          }
          throw new Error('Timed out waiting for ' + label);
        };

        document.querySelector('[data-testid="btn-dice-close"]')?.click();
        await waitFor(() => !document.querySelector('[data-testid="fate-dice-stage"]'), 5000, 'dice stage closed');
        await sleep(120);
        const afterCloseMetrics = window.__ubDiceMetrics ? { ...window.__ubDiceMetrics } : null;

        // Switch theme to ink-night
        document.querySelector('[data-testid="tab-settings"]')?.click();
        await sleep(220);
        if (!document.querySelector('[data-testid="btn-theme-ink"]')) {
          const appBtn = await waitFor(() => document.querySelector('[data-testid="settings-appearance"]'), 5000, 'settings-appearance');
          appBtn.click();
        }
        const inkBtn = await waitFor(() => document.querySelector('[data-testid="btn-theme-ink"]'), 5000, 'btn-theme-ink');
        inkBtn.click();
        await sleep(200);

        document.querySelector('[data-testid="tab-theater"]')?.click();
        await sleep(260);
        document.querySelector('[data-testid="btn-open-fate-dice"]')?.click();
        await waitFor(() => document.querySelector('[data-testid="fate-dice-stage"]'), 6000, 'ink dice open');
        await sleep(320);
        document.querySelector('[data-testid="btn-dice-roll"]')?.click();
        await waitFor(
          () => document.querySelector('[data-testid="fate-dice-stage"]')?.getAttribute('data-dice-phase') === 'settled',
          8000,
          'ink 3D dice settle',
        );
        await sleep(320);
        return { afterCloseMetrics };
      })()`);

      if (inkRoll.afterCloseMetrics) {
        assert.equal(inkRoll.afterCloseMetrics.activeContexts, 0, 'WebGL context leaked after closing 3D dice');
        assert.equal(
          inkRoll.afterCloseMetrics.totalDisposed,
          inkRoll.afterCloseMetrics.totalCreated,
          'Not all WebGL contexts were disposed',
        );
      }
      captureAndroidScreen('23b-stage5c-ink-dice-3d.png');

      // Close, enable reduced-motion -> verify 2D geometric seal fallback without creating new WebGL context -> restore defaults
      const reducedCheck = await cdp.evalJs(`(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitFor = async (fn, ms = 10000, label = 'cond') => {
          const end = Date.now() + ms;
          while (Date.now() < end) {
            const v = fn();
            if (v) return v;
            await sleep(60);
          }
          throw new Error('Timed out waiting for ' + label);
        };

        document.querySelector('[data-testid="btn-dice-close"]')?.click();
        await waitFor(() => !document.querySelector('[data-testid="fate-dice-stage"]'), 5000, 'ink dice closed');
        await sleep(120);
        const createdBefore = window.__ubDiceMetrics?.totalCreated ?? 0;

        document.querySelector('[data-testid="tab-settings"]')?.click();
        await sleep(200);
        if (!document.querySelector('[data-testid="switch-reduced-motion"]')) {
          const appBtn = await waitFor(() => document.querySelector('[data-testid="settings-appearance"]'), 5000, 'settings-appearance');
          appBtn.click();
        }
        const rmToggle = await waitFor(
          () => document.querySelector('[data-testid="switch-reduced-motion"]'),
          5000,
          'switch-reduced-motion',
        );
        rmToggle.scrollIntoView({ block: 'center' });
        rmToggle.click();
        await sleep(180);

        document.querySelector('[data-testid="tab-theater"]')?.click();
        await sleep(220);
        document.querySelector('[data-testid="btn-open-fate-dice"]')?.click();
        const stage = await waitFor(() => document.querySelector('[data-testid="fate-dice-stage"]'), 5000, '2D fallback stage');
        const fallbackRenderer = stage.getAttribute('data-dice-renderer');
        const hasSvgFallback = Boolean(document.querySelector('[data-testid="fate-dice-2d-fallback"]'));
        document.querySelector('[data-testid="btn-dice-roll"]')?.click();
        await waitFor(
          () => document.querySelector('[data-testid="fate-dice-stage"]')?.getAttribute('data-dice-phase') === 'settled',
          4000,
          '2D instant settle',
        );
        document.querySelector('[data-testid="btn-dice-close"]')?.click();
        await waitFor(() => !document.querySelector('[data-testid="fate-dice-stage"]'), 4000, '2D stage closed');

        const createdAfter = window.__ubDiceMetrics?.totalCreated ?? 0;
        const activeFinal = window.__ubDiceMetrics?.activeContexts ?? 0;

        // Restore reduced-motion off and paper theme
        document.querySelector('[data-testid="tab-settings"]')?.click();
        await sleep(180);
        document.querySelector('[data-testid="switch-reduced-motion"]')?.click();
        await sleep(140);
        document.querySelector('[data-testid="btn-theme-paper"]')?.click();
        await sleep(180);

        return { fallbackRenderer, hasSvgFallback, createdBefore, createdAfter, activeFinal };
      })()`);

      assert.equal(reducedCheck.fallbackRenderer, '2d-fallback', 'Reduced motion did not switch to 2D fallback');
      assert.equal(reducedCheck.hasSvgFallback, true, '2D geometric SVG seal not rendered');
      assert.equal(reducedCheck.createdAfter, reducedCheck.createdBefore, 'Reduced motion must not allocate WebGL context');
      assert.equal(reducedCheck.activeFinal, 0, 'Final active WebGL context count must be 0');

      return `renderer=${paperRoll.rendererKind}, face=${paperRoll.faceNum}, gpuLeak=0, reducedMotion2D=OK`;
    });

    // -----------------------------------------------------------------------
    // CASE 24: Stage 5D — Editorial Theater, Frameless Cinema, Lightbox & 3D Deck
    // -----------------------------------------------------------------------
    await runCase(
      '24. Stage 5D: Editorial Theater, Frameless Mist Cinema, Lightbox & 3D Physical Deck',
      async () => {
        const stageAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 10000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="tab-theater"]')?.click();
          const stage = await waitFor(() => document.querySelector('[data-testid="theater-stage"]'), 8000, 'theater-stage');
          await sleep(260);

          const setNativeSelect = (sel, val) => {
            const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
            if (setter) setter.call(sel, val);
            else sel.value = val;
            sel.dispatchEvent(new Event('input', { bubbles: true }));
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          };

          // Ensure we are on a session that has an inline cinema shot (and cast dossiers)
          if (!document.querySelector('[data-testid="btn-open-lightbox"]')) {
            document.querySelector('[data-testid="btn-open-branches"]')?.click();
            const sel0 = await waitFor(() => document.querySelector('[data-testid="select-session"]'), 5000, 'select-session');
            const ids = Array.from(sel0.options).map((o) => o.value).filter(Boolean);
            document.querySelector('[data-testid="btn-close-sheet"]')?.click();
            await sleep(160);
            for (const id of ids) {
              document.querySelector('[data-testid="btn-open-branches"]')?.click();
              const sel = await waitFor(() => document.querySelector('[data-testid="select-session"]'), 5000, 'select-session-loop');
              setNativeSelect(sel, id);
              await sleep(450);
              if (document.querySelector('[data-testid="btn-open-lightbox"]')) break;
            }
          }
          if (!document.querySelector('[data-testid="btn-open-lightbox"]')) {
            const directBtns = document.querySelectorAll('[data-testid="btn-direct-shot"]');
            const lastDirect = directBtns[directBtns.length - 1];
            if (lastDirect) {
              lastDirect.click();
              const shootBtn = await waitFor(() => document.querySelector('[data-testid="btn-shoot"]'), 6000, 'btn-shoot');
              shootBtn.click();
              await waitFor(() => document.querySelector('[data-testid="btn-open-lightbox"]'), 20000, 'fresh shot persisted');
            }
          }

          const moonCount = document.querySelectorAll('.ub-armillary-moon').length;
          const stageRect = stage.getBoundingClientRect();
          const readingRatio = stageRect.height / window.innerHeight;

          const stillBtn = await waitFor(() => document.querySelector('[data-testid="btn-open-lightbox"]'), 6000, 'btn-open-lightbox');
          stillBtn.scrollIntoView({ block: 'center' });
          await sleep(420);
          const stillStyle = getComputedStyle(stillBtn);
          const img = await waitFor(() => {
            const el = stillBtn.querySelector('img');
            return el && el.complete && el.naturalWidth > 1 ? el : null;
          }, 12000, 'inline cinema img decoded');
          const revealed = img.classList.contains('is-revealed');
          const hasExpandCorner = stillBtn.querySelector('.ub-cin-expand') !== null;
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;

          return {
            moonCount,
            readingRatio,
            borderTop: stillStyle.borderTopWidth,
            revealed,
            hasExpandCorner,
            noOverflow,
          };
        })()`);

        assert.equal(stageAudit.moonCount, 0, 'Stage 5D must not render ArmillaryMoonMark on theater');
        assert.ok(stageAudit.readingRatio >= 0.5, `Reading viewport share too small: ${stageAudit.readingRatio}`);
        assert.equal(stageAudit.borderTop, '0px', 'Inline cinema still must be strictly frameless');
        assert.equal(stageAudit.revealed, true, 'Mist-focus reveal class missing on loaded still');
        assert.equal(stageAudit.hasExpandCorner, false, 'Corner zoom badge should not obscure inline still');
        assert.equal(stageAudit.noOverflow, true, 'Theater main stage caused horizontal overflow');
        captureAndroidScreen('24a-stage5d-paper-theater-cinema.png');

        // Lightbox check + screenshot
        const lightboxAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 8000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="btn-open-lightbox"]')?.click();
          const lb = await waitFor(() => document.querySelector('[data-testid="cinema-lightbox"]'), 6000, 'cinema-lightbox');
          await waitFor(() => lb.querySelector('img')?.naturalWidth > 1, 10000, 'lightbox img decoded');
          await sleep(220);
          const hasRetake = Boolean(document.querySelector('[data-testid="btn-lightbox-retake"]'));
          const zoomBtn = document.querySelector('[data-testid="btn-lightbox-zoom"]');
          zoomBtn?.click();
          await sleep(160);
          const zoomed = zoomBtn?.getAttribute('aria-pressed') === 'true';
          zoomBtn?.click();
          await sleep(140);
          return { hasRetake, zoomed };
        })()`);

        assert.equal(lightboxAudit.hasRetake, true, 'Lightbox should expose direct retake action');
        assert.equal(lightboxAudit.zoomed, true, 'Lightbox zoom toggle failed');
        captureAndroidScreen('24b-stage5d-lightbox.png');

        // 3D Physical Character Deck check + screenshot
        const deckAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 8000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="btn-close-lightbox"]')?.click();
          await waitFor(() => !document.querySelector('[data-testid="cinema-lightbox"]'), 5000, 'lightbox closed');
          await sleep(160);

          document.querySelector('[data-testid="btn-open-character-deck"]')?.click();
          await sleep(220);
          if (!document.querySelector('[data-testid="character-deck-overlay"]')) {
            // If pending people review intercepted deck entry, ignore pending item(s) then re-open deck
            for (let k = 0; k < 5; k += 1) {
              const ignoreBtn = Array.from(document.querySelectorAll('[data-testid="people-suggestion"] button'))
                .find((b) => b.textContent?.trim() === '忽略');
              if (!ignoreBtn) break;
              ignoreBtn.click();
              await sleep(260);
            }
            document.querySelector('[data-testid="btn-close-sheet"]')?.click();
            await sleep(180);
            document.querySelector('[data-testid="btn-open-character-deck"]')?.click();
          }
          const deck = await waitFor(() => document.querySelector('[data-testid="character-deck-overlay"]'), 6000, 'deck overlay');
          await sleep(320);
          const orbitCount = deck.querySelectorAll('.ub-hand-orbit').length;
          const flipper = await waitFor(() => document.querySelector('[data-testid="deck-focused-detail"]'), 5000, 'deck flipper');
          const transformStyle = getComputedStyle(flipper).transformStyle;

          document.querySelector('[data-testid="btn-deck-flip"]')?.click();
          await waitFor(() => flipper.getAttribute('data-flipped') === 'true', 5000, '3D card flipped');
          await sleep(520);
          const backVisible = Boolean(document.querySelector('[data-testid="deck-card-back"]'));
          const presenceBar = Boolean(document.querySelector('[data-testid="deck-presence-control"]'));
          return { orbitCount, transformStyle, backVisible, presenceBar };
        })()`);

        assert.equal(deckAudit.orbitCount, 0, 'Deck must not render legacy ub-hand-orbit rings');
        assert.equal(deckAudit.transformStyle, 'preserve-3d', '3D card flipper lost preserve-3d');
        assert.equal(deckAudit.backVisible, true, '3D card back dossier not visible');
        assert.equal(deckAudit.presenceBar, true, 'Presence control missing on 3D card back');
        captureAndroidScreen('24c-stage5d-deck-3d-back.png');

        // Close deck, switch to Ink-Night, capture ink-night theater with frameless dark still, then restore Paper
        await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 8000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="btn-close-deck"]')?.click();
          await waitFor(() => !document.querySelector('[data-testid="character-deck-overlay"]'), 5000, 'deck closed');
          await sleep(160);

          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(180);
          if (!document.querySelector('[data-testid="btn-theme-ink"]')) {
            document.querySelector('[data-testid="settings-appearance"]')?.click();
          }
          const inkBtn = await waitFor(() => document.querySelector('[data-testid="btn-theme-ink"]'), 5000, 'btn-theme-ink');
          inkBtn.click();
          await sleep(200);

          document.querySelector('[data-testid="tab-theater"]')?.click();
          const stillBtn = await waitFor(() => document.querySelector('[data-testid="btn-open-lightbox"]'), 6000, 'ink still');
          stillBtn.scrollIntoView({ block: 'center' });
          await sleep(320);
        })()`);
        captureAndroidScreen('24d-stage5d-ink-theater-cinema.png');

        await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(180);
          document.querySelector('[data-testid="btn-theme-paper"]')?.click();
          await sleep(180);
        })()`);

        return `frameless=OK, readingShare=${stageAudit.readingRatio.toFixed(2)}, lightboxRetake=OK, deck3d=preserve-3d`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 25: Stage 5E Tavern Workshop Six Modules & 9-Section Flagship Settings
    // -----------------------------------------------------------------------
    await runCase(
      '25. Stage 5E: Ex-Libris Workshop Gallery, Sliding Pills, 9-Section Settings Digest & Persistence',
      async () => {
        const workshopAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 8000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          // Ensure Paper theme first
          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(180);
          if (!document.querySelector('[data-testid="btn-theme-paper"]')) {
            document.querySelector('[data-testid="settings-appearance"]')?.click();
            await sleep(160);
          }
          document.querySelector('[data-testid="btn-theme-paper"]')?.click();
          await sleep(180);

          document.querySelector('[data-testid="tab-tavern"]')?.click();
          const shelves = await waitFor(
            () => document.querySelector('.wk-shelves[data-sliding-ready="true"]'),
            6000,
            'sliding workshop shelves',
          );
          document.querySelector('[data-testid="workshop-card"]')?.click();
          await waitFor(
            () => document.querySelectorAll('[data-testid="tavern-card-item"]').length >= 1,
            6000,
            'workshop cards',
          );
          await sleep(260);
          const bookplates = document.querySelectorAll('[data-testid="card-bookplate"]').length;
          const legacyOrbs = document.querySelectorAll(
            '[data-testid="card-bookplate"] circle, [data-testid="card-bookplate"] ellipse',
          ).length;
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          return { slidingReady: Boolean(shelves), bookplates, legacyOrbs, noOverflow };
        })()`);

        assert.equal(workshopAudit.slidingReady, true, 'Workshop sliding pill not ready on WebView 91');
        assert.ok(workshopAudit.bookplates >= 1, 'Expected at least 1 ex-libris bookplate in Workshop');
        assert.equal(workshopAudit.legacyOrbs, 0, 'Ex-libris bookplate must not contain legacy circles/ellipses');
        assert.equal(workshopAudit.noOverflow, true, 'Workshop mobile layout overflowed horizontally');
        captureAndroidScreen('25a-stage5e-paper-workshop.png');

        const settingsAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 8000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(220);
          const backBtn = document.querySelector('[data-testid="settings-back"]');
          if (backBtn && backBtn.getClientRects().length) {
            backBtn.click();
            await sleep(180);
          }
          const digest = await waitFor(
            () => document.querySelector('[data-testid="settings-live-digest"]'),
            6000,
            'settings-live-digest',
          );
          const nineIds = [
            'appearance',
            'reader',
            'feedback',
            'routes',
            'text-params',
            'cinema',
            'tavern',
            'archive',
            'advanced',
          ];
          const presentCount = nineIds.filter((id) =>
            Boolean(document.querySelector('[data-testid="settings-' + id + '"]')),
          ).length;
          const bodyText = document.body.textContent || '';
          const hasBannedSlogan =
            bodyText.includes('翻至此页，故事由你续写') || bodyText.includes('文字占位');
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          return {
            digestText: digest.textContent?.trim() || '',
            presentCount,
            hasBannedSlogan,
            noOverflow,
          };
        })()`);

        assert.equal(settingsAudit.presentCount, 9, `Expected all 9 settings sections, got ${settingsAudit.presentCount}`);
        assert.equal(settingsAudit.hasBannedSlogan, false, 'Legacy slogan or jargon detected in Settings');
        assert.equal(settingsAudit.noOverflow, true, 'Settings index caused horizontal overflow');
        captureAndroidScreen('25b-stage5e-paper-settings-index.png');

        const subPageAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 8000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="settings-cinema"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="cinema-settings-section"]'),
            6000,
            'cinema settings section',
          );
          const wideBtn = await waitFor(
            () => document.querySelector('[data-testid="cinema-size-1792x1024"]'),
            5000,
            'cinema wide button',
          );
          wideBtn.click();
          await sleep(280);
          const pressed = wideBtn.getAttribute('aria-pressed') === 'true';
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          return { pressed, noOverflow };
        })()`);

        assert.equal(subPageAudit.pressed, true, 'Cinema 16:9 segmented option did not activate');
        assert.equal(subPageAudit.noOverflow, true, 'Cinema settings sub-page overflowed');
        captureAndroidScreen('25c-stage5e-paper-settings-cinema.png');

        await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          document.querySelector('[data-testid="settings-back"]')?.click();
          await sleep(160);
          document.querySelector('[data-testid="settings-appearance"]')?.click();
          await sleep(160);
          document.querySelector('[data-testid="btn-theme-ink"]')?.click();
          await sleep(180);
          document.querySelector('[data-testid="settings-back"]')?.click();
          await sleep(220);
        })()`);
        captureAndroidScreen('25d-stage5e-ink-settings-index.png');

        // Restore Paper theme cleanly
        await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          document.querySelector('[data-testid="settings-appearance"]')?.click();
          await sleep(160);
          document.querySelector('[data-testid="btn-theme-paper"]')?.click();
          await sleep(160);
        })()`);

        return `exLibris=${workshopAudit.bookplates}, sections=${settingsAudit.presentCount}/9, cinemaWide=OK`;
      },
    );

    // All original and workshop cases must finish before the exception audit.
    // -----------------------------------------------------------------------
    await runCase('26. Zero Unhandled JS Runtime Exceptions in WebView 91', async () => {
      assert.equal(
        cdp.runtimeErrors.length,
        0,
        `Detected ${cdp.runtimeErrors.length} unhandled WebView exceptions: ${cdp.runtimeErrors.join(' | ')}`,
      );
      return '0 unhandled exceptions';
    });

    console.log(`\nANDROID_12_EMU_E2E_ALL_PASSED (${results.length}/${results.length})`);
    console.log(`Screenshots saved in: ${shotsDir}`);
  } finally {
    cdp.ws.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('\nANDROID_12_EMU_E2E_FAILED:', err instanceof Error ? err.stack || err.message : err);
  process.exit(1);
});
