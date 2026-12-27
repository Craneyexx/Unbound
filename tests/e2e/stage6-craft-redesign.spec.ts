import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { createStoreZipBytes } from '../../src/core/archive/simpleZip.js';
import { portraitCard } from '../workshop/fixtures.mjs';

function crc32Png(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32Png(out.subarray(4, 8 + data.length)), false);
  return out;
}

function createRichCoverPng(w = 240, h = 340): Buffer {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * (w * 3 + 1);
    raw[rowOff] = 0;
    const ty = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x += 1) {
      const pxOff = rowOff + 1 + x * 3;
      const border =
        ((x === 18 || x === w - 18) && y >= 18 && y <= h - 18) ||
        ((y === 18 || y === h - 18) && x >= 18 && x <= w - 18);
      const dist = Math.hypot(x - w * 0.5, y - h * 0.36);
      const crimson = Math.max(0, 1 - dist / 90);
      if (border) {
        raw[pxOff] = 222;
        raw[pxOff + 1] = 186;
        raw[pxOff + 2] = 116;
      } else {
        raw[pxOff] = Math.min(255, Math.round(28 + crimson * 155 + ty * 20));
        raw[pxOff + 1] = Math.min(255, Math.round(22 + crimson * 40 + ty * 12));
        raw[pxOff + 2] = Math.min(255, Math.round(26 + crimson * 34 + ty * 16));
      }
    }
  }
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, w, false);
  iv.setUint32(4, h, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = new Uint8Array(deflateSync(raw));
  return Buffer.concat([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

function buildSampleEpub(title: string, author: string): Buffer {
  const enc = (s: string) => new TextEncoder().encode(s);
  const coverBytes = new Uint8Array(createRichCoverPng());
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;
  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title><dc:creator>${author}</dc:creator><dc:language>zh-CN</dc:language>
    <dc:identifier id="uid">urn:uuid:craft-redesign-epub</dc:identifier>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover-img" href="Images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx"><itemref idref="ch1"/></spine>
</package>`;
  const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:craft-redesign-epub"/></head>
  <docTitle><text>${title}</text></docTitle>
  <navMap><navPoint id="n1" playOrder="1"><navLabel><text>第一章 雾港敲门声</text></navLabel><content src="Text/ch1.xhtml"/></navPoint></navMap>
</ncx>`;
  const ch1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章 雾港敲门声</title></head><body><h1>第一章 雾港敲门声</h1><p>深夜的大昌市笼罩在一层灰白浓雾之中。七中教学楼三层的走廊感应灯闪烁三下，随即彻底熄灭，门外响起有节奏的叩门声。</p></body></html>`;
  return Buffer.from(
    createStoreZipBytes([
      { name: 'mimetype', data: enc('application/epub+zip') },
      { name: 'META-INF/container.xml', data: enc(containerXml) },
      { name: 'OEBPS/content.opf', data: enc(opfXml) },
      { name: 'OEBPS/toc.ncx', data: enc(ncxXml) },
      { name: 'OEBPS/Images/cover.png', data: coverBytes },
      { name: 'OEBPS/Text/ch1.xhtml', data: enc(ch1) },
    ]),
  );
}

async function waitSettle(page: Page, ms = 300) {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(ms);
}

test('Visual & Functional Audit — Photorealistic Bookshelf, 3D Inspect, Bento Workshop, Open-Book Theater & Clean Settings', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  const shotDir = 'artifacts/craft-redesign';
  mkdirSync(shotDir, { recursive: true });

  const assertNoOverflow = async (label: string) => {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${label} overflow`).toBeLessThanOrEqual(1);
  };

  // ==================== 1. Mobile 390x844 ====================
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // Import 《神秘复苏》 EPUB + 1 cloth TXT book
  await page.getByTestId('input-import-book').setInputFiles([
    { name: '神秘复苏.epub', mimeType: 'application/epub+zip', buffer: buildSampleEpub('神秘复苏', '佛前献花') },
    { name: '山海旧卷.txt', mimeType: 'text/plain', buffer: Buffer.from('第一章 寒鸦渡\n\n秋风掠过石桥，檐下纸灯轻轻摇晃。', 'utf8') },
  ]);
  await expect(page.getByTestId('bookshelf-wood-wall')).toBeVisible();
  await page.getByRole('button', { name: '关闭提示' }).click().catch(() => {});
  await waitSettle(page, 350);
  await assertNoOverflow('mobile-paper-bookshelf');
  await page.screenshot({ path: `${shotDir}/01-mobile-paper-bookshelf.png` });

  // Tap book -> 3D Pull-Out Inspect overlay over blurred real-wood shelf
  await page.locator('[data-testid^="shelf-book-"]').first().click();
  await expect(page.getByTestId('bookshelf-inspect-overlay')).toBeVisible();
  await expect(page.getByTestId('book-inspect-card')).toBeVisible();
  await expect(page.getByTestId('bookshelf-3d-viewport')).toHaveAttribute('data-3d-idle', 'true', { timeout: 8000 });
  await waitSettle(page, 250);
  await page.screenshot({ path: `${shotDir}/02-mobile-paper-book-inspect.png` });

  // Trigger cover-unfold -> Reader -> Enter Theater (Open-Book Desk Animation!)
  await page.getByTestId('btn-inspect-open-book').click();
  await expect(page.getByTestId('book-reader-view')).toBeVisible({ timeout: 8000 });
  if (!(await page.getByTestId('btn-enter-theater-from-reader').isVisible())) {
    await page.getByTestId('btn-toggle-reader-hud').click();
  }
  await page.getByTestId('btn-enter-theater-from-reader').click();
  await expect(page.getByTestId('theater-desk-stage')).toBeVisible({ timeout: 8000 });
  await expect(page.getByTestId('theater-opening-folio')).toHaveAttribute('data-spread-state', 'open', { timeout: 5000 });
  await waitSettle(page, 300);
  await assertNoOverflow('mobile-paper-theater-desk');
  await page.screenshot({ path: `${shotDir}/03-mobile-paper-theater-desk.png` });

  // Back to YueJing-style Compact Theater Lobby
  await page.getByTestId('btn-theater-back-lobby').click();
  await expect(page.getByTestId('theater-lobby')).toBeVisible();
  await waitSettle(page, 250);
  await assertNoOverflow('mobile-paper-theater-lobby');
  await page.screenshot({ path: `${shotDir}/04-mobile-paper-theater-lobby.png` });

  // Tavern Bento Workshop (import portrait card to show real fanned deck!)
  await page.getByTestId('tab-tavern').click();
  await expect(page.getByTestId('workshop-bento-hub')).toBeVisible();
  await page.getByTestId('input-workbench-quick-import').setInputFiles({
    name: '沈青崖.png',
    mimeType: 'image/png',
    buffer: portraitCard(),
  });
  await expect(page.getByTestId('workshop-module-cards')).toBeVisible();
  await page.getByTestId('btn-workbench-back').click();
  await expect(page.getByTestId('workshop-bento-hub')).toBeVisible();
  await waitSettle(page, 300);
  await assertNoOverflow('mobile-paper-workshop-bento');
  await page.screenshot({ path: `${shotDir}/05-mobile-paper-workshop-bento.png` });

  // Settings (Zero 3D orbs, clean compact realm strip)
  await page.getByTestId('tab-settings').click();
  await expect(page.getByTestId('settings-realm-strip')).toBeVisible();
  await expect(page.getByTestId('tri-realm-sanctuary-card')).toHaveCount(0);
  await waitSettle(page, 250);
  await assertNoOverflow('mobile-paper-settings');
  await page.screenshot({ path: `${shotDir}/06-mobile-paper-settings.png` });

  // Switch to Ink-Night via compact paper strip & capture Ink-Night mobile screens
  await page.getByTestId('settings-quick-realm-ink-night').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
  await waitSettle(page, 250);
  await page.screenshot({ path: `${shotDir}/07-mobile-ink-settings.png` });

  await page.getByTestId('tab-bookshelf').click();
  await waitSettle(page, 300);
  await page.screenshot({ path: `${shotDir}/08-mobile-ink-bookshelf.png` });

  await page.getByTestId('tab-tavern').click();
  await waitSettle(page, 250);
  await page.screenshot({ path: `${shotDir}/09-mobile-ink-workshop-bento.png` });

  // ==================== 2. Desktop 1280x800 ====================
  await page.setViewportSize({ width: 1280, height: 800 });

  // Desktop Ink-Night Settings (verify spacious 2-column split, zero cramping!)
  await page.getByTestId('tab-settings').click();
  await expect(page.getByTestId('appearance-settings-section')).toBeVisible();
  await waitSettle(page, 250);
  await assertNoOverflow('desktop-ink-settings');
  await page.screenshot({ path: `${shotDir}/10-desktop-ink-settings.png` });

  // Switch to Paper & capture Desktop Bookshelf + Bento + Open-Book Theater
  await page.getByTestId('rail-inkdrop-paper').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

  await page.getByTestId('tab-bookshelf').click();
  await waitSettle(page, 300);
  await assertNoOverflow('desktop-paper-bookshelf');
  await page.screenshot({ path: `${shotDir}/11-desktop-paper-bookshelf.png` });

  await page.getByTestId('tab-tavern').click();
  await waitSettle(page, 250);
  await assertNoOverflow('desktop-paper-workshop-bento');
  await page.screenshot({ path: `${shotDir}/12-desktop-paper-workshop-bento.png` });

  await page.getByTestId('tab-theater').click();
  await page.getByTestId('theater-lobby-hero').click();
  await expect(page.getByTestId('theater-desk-stage')).toBeVisible();
  await expect(page.getByTestId('theater-opening-folio')).toHaveAttribute('data-spread-state', 'open', { timeout: 5000 });
  await waitSettle(page, 250);
  await assertNoOverflow('desktop-paper-theater-desk');
  await page.screenshot({ path: `${shotDir}/13-desktop-paper-theater-desk.png` });

  expect(errors).toEqual([]);
});
