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

/** Creates a genuinely valid, crisp editorial book cover PNG (gradient + inner gilt frame). */
function createEditorialCoverPng(
  topRgb: [number, number, number],
  bottomRgb: [number, number, number],
  accentRgb: [number, number, number],
  w = 120,
  h = 168,
): Buffer {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const rowOff = y * (w * 3 + 1);
    raw[rowOff] = 0;
    const t = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x += 1) {
      const pxOff = rowOff + 1 + x * 3;
      const onFrame =
        ((x === 14 || x === w - 12) && y >= 14 && y <= h - 14) ||
        ((y === 14 || y === h - 14) && x >= 14 && x <= w - 12);
      const onSun = (x - w * 0.52) ** 2 + (y - h * 0.36) ** 2 <= 18 * 18;
      if (onFrame || onSun) {
        raw[pxOff] = accentRgb[0];
        raw[pxOff + 1] = accentRgb[1];
        raw[pxOff + 2] = accentRgb[2];
      } else {
        raw[pxOff] = Math.round(topRgb[0] + (bottomRgb[0] - topRgb[0]) * t);
        raw[pxOff + 1] = Math.round(topRgb[1] + (bottomRgb[1] - topRgb[1]) * t);
        raw[pxOff + 2] = Math.round(topRgb[2] + (bottomRgb[2] - topRgb[2]) * t);
      }
    }
  }
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, w, false);
  iv.setUint32(4, h, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = new Uint8Array(deflateSync(raw));
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

const EPUB_COVER_PNG = createEditorialCoverPng([22, 34, 46], [11, 16, 22], [198, 164, 104]);
const CUSTOM_COVER_PNG = createEditorialCoverPng([78, 42, 34], [42, 22, 18], [218, 182, 128]);

function buildNonStandardCalibreEpub(title: string, author: string): Buffer {
  const enc = (s: string) => new TextEncoder().encode(s);
  const coverBytes = new Uint8Array(EPUB_COVER_PNG);

  // Deliberately non-standard Calibre / Chinese webnovel EPUB:
  // - NO `properties="cover-image"`
  // - `meta[name="cover"]` points to `titlepage.xhtml` (XHTML, NOT an image — breaks foliate-js default getCover!)
  // - Real cover is an `<svg><image xlink:href="../Images/封面.png"/>` inside `Text/titlepage.xhtml`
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
    <dc:identifier id="uid">urn:uuid:stage5b-epub-cover-test</dc:identifier>
    <meta name="cover" content="titlepage"/>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="titlepage" href="Text/titlepage.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="img_cover" href="Images/封面.png" media-type="image/png"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="titlepage"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
  <guide>
    <reference type="cover" title="封面" href="Text/titlepage.xhtml"/>
  </guide>
</package>`;

  const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:stage5b-epub-cover-test"/></head>
  <docTitle><text>${title}</text></docTitle>
  <navMap>
    <navPoint id="n1" playOrder="1"><navLabel><text>第一卷 雾起青石</text></navLabel><content src="Text/ch1.xhtml"/></navPoint>
    <navPoint id="n2" playOrder="2"><navLabel><text>第二卷 长街灯影</text></navLabel><content src="Text/ch2.xhtml"/></navPoint>
  </navMap>
</ncx>`;

  const titlepageXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>封面</title></head>
  <body>
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 240 320">
      <image width="240" height="320" xlink:href="../Images/封面.png"/>
    </svg>
  </body>
</html>`;

  const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一卷 雾起青石</title></head>
  <body>
    <h1>第一卷 雾起青石</h1>
    <p>夜雾漫过石桥，檐下的旧灯轻轻晃动，远处钟声低沉。</p>
    <p>沈青崖收拢衣袖，推开半掩的木门，屋内案头只留一盏冷茶。</p>
  </body>
</html>`;

  const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二卷 长街灯影</title></head>
  <body>
    <h1>第二卷 长街灯影</h1>
    <p>长街尽头雾气渐散，微光映出石碑上未竟的刻字。</p>
  </body>
</html>`;

  const zipBytes = createStoreZipBytes([
    { name: 'mimetype', data: enc('application/epub+zip') },
    { name: 'META-INF/container.xml', data: enc(containerXml) },
    { name: 'OEBPS/content.opf', data: enc(opfXml) },
    { name: 'OEBPS/toc.ncx', data: enc(ncxXml) },
    { name: 'OEBPS/Text/titlepage.xhtml', data: enc(titlepageXhtml) },
    { name: 'OEBPS/Text/ch1.xhtml', data: enc(ch1Xhtml) },
    { name: 'OEBPS/Text/ch2.xhtml', data: enc(ch2Xhtml) },
    { name: 'OEBPS/Images/封面.png', data: coverBytes },
  ]);

  return Buffer.from(zipBytes);
}

test.describe('Stage 5B — Fine-Press Bookshelf, Hardcover Artwork, EPUB Cover Chain & Immersive Reader', () => {
  test('delivers un-nested fine-press bookshelf, extracts non-standard EPUB cover, supports custom cover replace/restore, refines reader & captures visual audit', async ({
    page,
    browserName,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const shotDir = `artifacts/stage5b/${browserName}`;
    mkdirSync(shotDir, { recursive: true });

    // 1. Desktop 1280x800
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    const epubBuf = buildNonStandardCalibreEpub('神秘复苏 · 雾街卷', '佛前献花');
    await page.getByTestId('input-import-book').setInputFiles([
      {
        name: '神秘复苏.epub',
        mimeType: 'application/epub+zip',
        buffer: epubBuf,
      },
      {
        name: '山海旧卷.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 寒鸦渡\n\n秋风掠过石桥，檐下纸灯轻轻摇晃，提灯人驻足片刻。\n\n第二章 雨落长亭\n\n远山衔暮色，青瓦生寒烟，未完的书页停在最安静的一行。',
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
      {
        name: '沧浪记异.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 孤舟泊岸\n\n江雾微沉，渡口石阶上留着半截熄灭的松烟香。',
          'utf8',
        ),
      },
    ]);

    await expect(page.getByTestId('book-card')).toHaveCount(4);

    // Anti-template visual redlines: zero cartoon stitches, zero white glyph box, zero floating moon on shelf, zero jargon
    await expect(page.locator('.ub-cover-stitches')).toHaveCount(0);
    await expect(page.locator('.ub-cover-cartouche')).toHaveCount(0);
    await expect(page.locator('.ub-armillary-moon')).toHaveCount(0);
    await expect(page.locator('.ub-wall-cover-stage')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('案头正读');
    await expect(page.locator('body')).not.toContainText('文字占位');
    await expect(page.locator('body')).not.toContainText('继续展卷');

    // Non-standard Calibre/Chinese EPUB cover MUST be extracted and genuinely decoded!
    await expect(page.getByTestId('book-cover-img')).toHaveCount(1);
    const epubCoverDecoded = await page.getByTestId('book-cover-img').evaluate((el) => {
      const img = el as HTMLImageElement;
      return img.complete && img.naturalWidth > 0 && img.naturalHeight > 0;
    });
    expect(epubCoverDecoded).toBe(true);

    // Dismiss import banner so bookshelf audit screenshots show pure resting library state
    await page.getByRole('button', { name: '关闭提示' }).click();

    // Reading desk hero displays the real chapter & vermilion bookmark ribbon
    await expect(page.getByTestId('book-reading-ribbon').first()).toBeVisible();

    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-bookshelf.png` });

    // Switch Desktop to Ink-Night & capture
    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/desktop-1280-ink-bookshelf.png` });

    // Switch back to Paper
    await page.getByTestId('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // 2. Test Manual Custom Cover Replacement & Restoration on a TXT Book via Native Book Detail Sheet
    // Open more menu on hero TXT book (last imported = 沧浪记异 or first card)
    const txtCard = page.locator('[data-testid="book-card"]').filter({ hasText: '山海旧卷' }).first();
    await txtCard.locator('[data-testid^="btn-book-more-"]').click();
    await page.getByTestId('menu-book-details').click();
    await expect(page.getByTestId('book-detail-sheet')).toBeVisible();

    // Upload custom cover image
    await page.getByTestId('input-book-cover').setInputFiles({
      name: 'custom-cover.png',
      mimeType: 'image/png',
      buffer: CUSTOM_COVER_PNG,
    });
    await expect(page.getByTestId('book-cover-notice')).toContainText('已更新自定义封面');
    await expect(page.getByTestId('book-detail-sheet').getByTestId('book-cover-img')).toBeVisible();
    const customDecoded = await page
      .getByTestId('book-detail-sheet')
      .getByTestId('book-cover-img')
      .evaluate((el) => {
        const img = el as HTMLImageElement;
        return img.complete && img.naturalWidth > 0;
      });
    expect(customDecoded).toBe(true);
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-book-detail.png` });

    // Close detail sheet & reload -> verify custom cover persisted!
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(page.getByTestId('book-detail-sheet')).toHaveCount(0);
    await expect(page.getByTestId('book-cover-img')).toHaveCount(2);

    await page.reload();
    await expect(page.getByTestId('book-card')).toHaveCount(4);
    await expect(page.getByTestId('book-cover-img')).toHaveCount(2);

    // Restore clothbound hardcover on 山海旧卷
    const txtCardAfter = page.locator('[data-testid="book-card"]').filter({ hasText: '山海旧卷' }).first();
    await txtCardAfter.locator('[data-testid^="btn-book-more-"]').click();
    await page.getByTestId('menu-book-details').click();
    await page.getByTestId('btn-restore-book-cover').click();
    await expect(page.getByTestId('book-cover-notice')).toContainText('恢复默认精装布面封面');
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(page.getByTestId('book-cover-img')).toHaveCount(1);

    // 3. Mobile 390x844 Visual Audit & Immersive Reader Flow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(240);

    // Zero horizontal overflow on mobile
    const shelfNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(shelfNoOverflow).toBe(true);
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-bookshelf.png` });

    // Switch to Ink-Night via compact header inkdrop button (paper -> clear -> ink-night)
    await page.getByTestId('btn-quick-theme-toggle').click();
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-bookshelf.png` });

    // Return to paper
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // Open TXT book -> verify folio unfold shell mounts cleanly -> open HUD -> TOC sliding pill -> Typography sheet
    const openTxtCard = page.locator('[data-testid="book-card"]').filter({ hasText: '山海旧卷' }).first();
    await openTxtCard.getByTestId('btn-open-book').click();
    await expect(page.getByTestId('txt-reader-content')).toBeVisible();
    await page.waitForTimeout(260);
    await page.screenshot({ path: `${shotDir}/mobile-390-reader-clean.png` });

    // Reveal staggered spring HUD
    await page.getByTestId('btn-toggle-reader-hud').click();
    await expect(page.getByTestId('reader-hud-top')).not.toHaveClass(/is-hidden/);
    await expect(page.getByTestId('reader-hud-bottom')).not.toHaveClass(/is-hidden/);
    await page.waitForTimeout(280);
    await page.screenshot({ path: `${shotDir}/mobile-390-reader-hud.png` });

    // Open TOC Drawer -> verify sliding pill across tabs
    await page.getByTestId('btn-toggle-toc').click();
    await expect(page.getByTestId('reader-toc')).toBeVisible();
    await expect(page.locator('.ub-toc-tabs[data-sliding-ready="true"]')).toBeVisible();
    await page.waitForTimeout(240);
    await page.screenshot({ path: `${shotDir}/mobile-390-reader-toc.png` });
    await page.getByTestId('reader-tab-bookmarks').click();
    await page.waitForTimeout(180);
    await page.getByRole('button', { name: '收起', exact: true }).click();

    // Open Typography Sheet -> switch to Night paper -> capture -> swipe down to dismiss
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-open-typography').click();
    await expect(page.getByTestId('reader-typography-sheet')).toBeVisible();
    await page.getByTestId('reader-paper-theme-night').click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: `${shotDir}/mobile-390-reader-typography-night.png` });

    const sheetDragZone = page.locator('[data-testid="reader-typography-sheet"] .ub-sheet-drag-zone');
    const box = await sheetDragZone.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5 + 140, { steps: 6 });
      await page.mouse.up();
    }
    await expect(page.getByTestId('reader-typography-sheet')).toHaveCount(0);

    // Desktop 1280x800 reader HUD screenshot (night paper)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: `${shotDir}/desktop-1280-reader-night-hud.png` });

    // Return to bookshelf -> verify App theme stays Paper
    await page.getByRole('button', { name: '← 书架' }).click();
    await expect(page.getByTestId('bookshelf-count')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // 4. Test silent one-time background cover backfill on legacy EPUB without altering progress
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('unbound_core_db');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction('records', 'readwrite');
        const store = tx.objectStore('records');
        const all = await new Promise<Array<{ key: string; collection: string; id: string; payload: Record<string, unknown>; updatedAt: number }>>((resolve, reject) => {
          const req = store.getAll();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        for (const rec of all) {
          if (rec.collection === 'books' && rec.payload.format === 'epub') {
            rec.payload.coverPath = undefined;
            rec.payload.coverMimeType = undefined;
            rec.payload.coverSource = undefined;
            rec.payload.coverBackfillAttempted = undefined;
            rec.payload.progress = {
              ...(rec.payload.progress as Record<string, unknown>),
              chapterIndex: 1,
              chapterTitle: '第一卷 雾起青石',
              scrollRatio: 0.35,
              fraction: 0.5,
            };
            store.put(rec);
          }
        }
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    });

    await page.reload();
    // Silent background backfill must restore the EPUB real cover automatically!
    await expect(page.getByTestId('book-cover-img')).toHaveCount(1, { timeout: 10000 });
    // And reading progress must be 100% preserved!
    const epubCard = page.locator('[data-testid="book-card"]').filter({ hasText: '神秘复苏' }).first();
    await expect(epubCard).toContainText('50%');

    expect(errors).toEqual([]);
  });
});
