import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { createStoreZipBytes } from '../../src/core/archive/simpleZip.js';

function crc32Png(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32Png(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

/** Generates a richly detailed editorial cover PNG (dark misty harbor + gilt emblem & rule). */
function createRichMistyCoverPng(w = 180, h = 256): Buffer {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * (w * 3 + 1);
    raw[rowOff] = 0;
    const ty = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x += 1) {
      const pxOff = rowOff + 1 + x * 3;
      const border =
        ((x === 16 || x === w - 16) && y >= 16 && y <= h - 16) ||
        ((y === 16 || y === h - 16) && x >= 16 && x <= w - 16);
      const innerRule = y === Math.round(h * 0.66) && x >= 38 && x <= w - 38;
      const distMoon = Math.hypot(x - w * 0.5, y - h * 0.34);
      const isMoonRing = Math.abs(distMoon - 26) <= 1.8;
      const isMoonGlow = distMoon < 44;

      if (border || innerRule || isMoonRing) {
        raw[pxOff] = 216;
        raw[pxOff + 1] = 178;
        raw[pxOff + 2] = 108;
      } else {
        const glow = isMoonGlow ? (1 - distMoon / 44) * 34 : 0;
        const r = Math.min(255, Math.round(18 + ty * 26 + glow * 0.9));
        const g = Math.min(255, Math.round(28 + ty * 22 + glow * 0.72));
        const b = Math.min(255, Math.round(38 + ty * 18 + glow * 0.5));
        raw[pxOff] = r;
        raw[pxOff + 1] = g;
        raw[pxOff + 2] = b;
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
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

function buildRealisticEpub(title: string, author: string): Buffer {
  const enc = (s: string) => new TextEncoder().encode(s);
  const coverBytes = new Uint8Array(createRichMistyCoverPng());

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:identifier id="uid">urn:uuid:stage6b-real-cover-epub</dc:identifier>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover-img" href="Images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

  const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:stage6b-real-cover-epub"/></head>
  <docTitle><text>${title}</text></docTitle>
  <navMap>
    <navPoint id="n1" playOrder="1"><navLabel><text>第一卷 鬼敲门</text></navLabel><content src="Text/ch1.xhtml"/></navPoint>
    <navPoint id="n2" playOrder="2"><navLabel><text>第二卷 大昌夜雾</text></navLabel><content src="Text/ch2.xhtml"/></navPoint>
  </navMap>
</ncx>`;

  const ch1 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一卷 鬼敲门</title></head><body><h1>第一卷 鬼敲门</h1><p>深夜教室的灯光闪烁不定，窗外雾色深沉，黑板上的字迹仿佛被人悄悄抹去。</p></body></html>`;

  const ch2 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二卷 大昌夜雾</title></head><body><h1>第二卷 大昌夜雾</h1><p>街灯尽头雾气弥漫，脚步声在空寂的青石街上缓缓回响。</p></body></html>`;

  return Buffer.from(
    createStoreZipBytes([
      { name: 'mimetype', data: enc('application/epub+zip') },
      { name: 'META-INF/container.xml', data: enc(containerXml) },
      { name: 'OEBPS/content.opf', data: enc(opfXml) },
      { name: 'OEBPS/toc.ncx', data: enc(ncxXml) },
      { name: 'OEBPS/Images/cover.png', data: coverBytes },
      { name: 'OEBPS/Text/ch1.xhtml', data: enc(ch1) },
      { name: 'OEBPS/Text/ch2.xhtml', data: enc(ch2) },
    ]),
  );
}

test.describe('Stage 6B — Full-3D Warm-Lit Wooden Bookshelf, Book Inspect & Cover Unfold', () => {
  test('renders 3D walnut bookshelf for 1-book & multi-book libraries, supports book draw-out rotation, 260ms cover unfold, 2.5D lite fallback & 0-GPU idle sleep', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const shotDir = `artifacts/stage6b/${browserName}`;
    mkdirSync(shotDir, { recursive: true });

    const assertNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
    };

    // 1. Mobile 390x844 First Perspective — Single Real-Cover EPUB Book (must look rich & curated, never barren!)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    const epubBuf = buildRealisticEpub('神秘复苏', '佛前献花');
    await page.getByTestId('input-import-book').setInputFiles({
      name: '神秘复苏.epub',
      mimeType: 'application/epub+zip',
      buffer: epubBuf,
    });
    await expect(page.getByTestId('book-card')).toHaveCount(1);
    await expect(page.getByTestId('book-cover-img')).toHaveCount(1);
    await page.getByRole('button', { name: '关闭提示' }).click();

    // Verify tactile header controls (zero isolated dark dot bead, top breathing >= 18px)
    const headerAudit = await page.evaluate(() => {
      const heading = document.querySelector('[data-testid="bookshelf-collapsible-header"] h1');
      const oldDot = document.querySelector('.ub-shelf-inkdrop-core');
      return {
        headingTop: heading ? Math.round(heading.getBoundingClientRect().top) : 0,
        hasOldDot: Boolean(oldDot),
      };
    });
    expect(headerAudit.headingTop).toBeGreaterThanOrEqual(18);
    expect(headerAudit.hasOldDot).toBe(false);

    const woodWall = page.getByTestId('bookshelf-wood-wall');
    await expect(woodWall).toBeVisible();

    await page.waitForTimeout(240);
    await assertNoOverflow('mobile-390-single-paper');
    await page.screenshot({ path: `${shotDir}/mobile-390-single-paper.png` });

    // Single-book Ink-Night capture (paper -> clear -> ink-night)
    await page.getByTestId('btn-quick-theme-toggle').click();
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(240);
    await page.screenshot({ path: `${shotDir}/mobile-390-single-ink.png` });

    // Return to Paper
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // 2. Multi-Book Library (4 Books: 1 real-cover EPUB + 3 fine-press clothbound TXT)
    await page.getByTestId('input-import-book').setInputFiles([
      {
        name: '山海旧卷.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 寒鸦渡\n\n秋风掠过石桥，檐下纸灯轻轻摇晃，提灯人驻足片刻。\n\n第二章 雨落长亭\n\n远山衔暮色，青瓦生寒烟。',
          'utf8',
        ),
      },
      {
        name: '雾港旧录.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 码头钟声\n\n海雾漫过青石堤岸，残灯在风里轻轻摇晃。',
          'utf8',
        ),
      },
      {
        name: '青灯笔谈.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 夜雨听檐\n\n雨滴落在青瓦之上，屋内案头摊开一卷尚未落款的手抄本。',
          'utf8',
        ),
      },
    ]);
    await expect(page.getByTestId('book-card')).toHaveCount(4);
    await page.getByRole('button', { name: '关闭提示' }).click();
    await page.waitForTimeout(260);
    await assertNoOverflow('mobile-390-multi-paper');
    await page.screenshot({ path: `${shotDir}/mobile-390-multi-paper.png` });

    // Clear (清朗 · 素雅白橡木阁) multi-book capture
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/mobile-390-multi-clear.png` });

    // Ink-Night (墨夜 · 深胡桃暗房书柜) multi-book capture
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/mobile-390-multi-ink.png` });

    // Back to Paper for 3D Book Draw-Out Inspect + Drag Rotation + Hinged Cover Unfold
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // 3. Draw out the lead book into cinematic 3D inspect mode & swipe horizontally to rotate
    await page.getByTestId('btn-hero-inspect-3d').click();
    await expect(page.getByTestId('bookshelf-inspect-overlay')).toBeVisible();
    await expect(page.getByTestId('book-inspect-card')).toBeVisible();
    const shelfViewport = page.getByTestId('bookshelf-3d-viewport');
    await expect(shelfViewport).toBeVisible();
    await expect(shelfViewport).toHaveAttribute('data-3d-idle', 'true', { timeout: 8000 });

    const renderMode = await shelfViewport.getAttribute('data-3d-mode');
    if (renderMode === 'webgl') {
      const metrics = await page.evaluate(
        () =>
          (
            window as unknown as {
              __ubSanctuary3dMetrics?: {
                rendererCreatedCount: number;
                activeRendererCount: number;
                isIdle: boolean;
                dpr: number;
              };
            }
          ).__ubSanctuary3dMetrics,
      );
      expect(metrics?.rendererCreatedCount).toBe(1);
      expect(metrics?.activeRendererCount).toBe(1);
      expect(metrics?.isIdle).toBe(true);
      expect(metrics?.dpr).toBeLessThanOrEqual(2);
    }

    const vpBox = await shelfViewport.boundingBox();
    expect(vpBox).not.toBeNull();
    if (vpBox) {
      await page.mouse.move(vpBox.x + vpBox.width * 0.5, vpBox.y + vpBox.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(vpBox.x + vpBox.width * 0.5 + 88, vpBox.y + vpBox.height * 0.5 - 8, {
        steps: 8,
      });
      await page.mouse.up();
    }
    await expect(shelfViewport).toHaveAttribute('data-3d-idle', 'true', { timeout: 8000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/mobile-390-inspect-3d-paper.png` });

    // Trigger 3D cover unfold -> enters reader cleanly without blocking
    await page.getByTestId('btn-inspect-open-book').click();
    await expect(page.getByTestId('book-reader-view')).toBeVisible({ timeout: 8000 });
    await page.getByLabel('返回书架').click();
    await expect(woodWall).toBeVisible();

    // 4. Verify List mode toggle (fast lightweight list for 100+ books) & return to wooden shelf
    await page.getByTestId('btn-toggle-shelf-layout').click();
    await expect(page.locator('.ub-book-list')).toBeVisible();
    await expect(woodWall).toHaveCount(0);
    await page.getByTestId('btn-toggle-shelf-layout').click();
    await expect(woodWall).toBeVisible();

    // 5. Switch to Lite (CSS 3D single-book inspect fallback) & capture mobile screenshot
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-reading-craft').click();
    await page.getByTestId('sanctuary-3d-mode-lite').click();
    await page.getByTestId('tab-bookshelf').click();
    await page.locator('[data-testid^="shelf-book-"]').first().click();
    await expect(page.getByTestId('bookshelf-3d-viewport')).toHaveAttribute(
      'data-3d-mode',
      'fallback-2d',
    );
    await expect(page.getByTestId('bookshelf-25d-fallback')).toBeVisible();
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/mobile-390-lite-25d-paper.png` });
    await page.getByTestId('btn-inspect-close').click();

    // Restore full 3D mode for Desktop 1280x800 captures (Paper + Ink-Night)
    await page.getByTestId('tab-settings').click();
    if (await page.getByTestId('settings-reading-craft').isVisible()) {
      await page.getByTestId('settings-reading-craft').click();
    }
    await page.getByTestId('sanctuary-3d-mode-full').click();
    await page.getByTestId('tab-bookshelf').click();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(woodWall).toBeVisible();
    await page.waitForTimeout(260);
    await assertNoOverflow('desktop-1280-multi-paper');
    await page.screenshot({ path: `${shotDir}/desktop-1280-multi-paper.png` });

    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(260);
    await assertNoOverflow('desktop-1280-multi-ink');
    await page.screenshot({ path: `${shotDir}/desktop-1280-multi-ink.png` });

    expect(errors).toEqual([]);
  });
});
