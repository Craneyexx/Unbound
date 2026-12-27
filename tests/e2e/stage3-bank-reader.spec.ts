import { expect, test, type Page } from '@playwright/test';
import { createStoreZipBytes } from '../../src/core/archive/simpleZip.js';
import type { BookRecord, CanonHandoff } from '../../src/core/books/bookStore.js';
import { clickMainTab } from './navHelper.js';

const paragraphs = Array.from({ length: 48 }, (_, i) => {
  const flag = i === 45 ? '【鲸骨银壶】封着【同章远端密信】。' : '';
  return `${i + 1} 号灯塔发出了光。海上起雾，岸边的潮汐还没有回来。${flag}`;
});
const second = '【次章密信】藏在船底。';

function makeEpub(): Buffer {
  const xhtml = (body: string) =>
    `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>灯塔</title></head><body>${body}</body></html>`;
  const entries = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
      <rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles>
      </container>`,
    'content.opf': `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:identifier id="id">urn:uuid:unbound-lighthouse</dc:identifier>
        <dc:title>灯塔</dc:title><dc:language>zh-CN</dc:language>
      </metadata>
      <manifest>
        <item id="n" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        <item id="a" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        <item id="b" href="ch2.xhtml" media-type="application/xhtml+xml"/>
      </manifest>
      <spine><itemref idref="a"/><itemref idref="b"/></spine>
    </package>`,
    'nav.xhtml': xhtml(`<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol>
      <li><a href="ch1.xhtml">第一章</a></li><li><a href="ch2.xhtml">第二章</a></li></ol></nav>`),
    'ch1.xhtml': xhtml('<h1>第一章</h1>' + paragraphs.map((line) => `<p>${line}</p>`).join('\n')),
    'ch2.xhtml': xhtml(`<h1>第二章</h1><p>${second}</p>`),
  };
  return Buffer.from(
    createStoreZipBytes(
      Object.entries(entries).map(([name, text]) => ({
        name,
        data: new TextEncoder().encode(text),
      })),
    ),
  );
}

/** Observe real browser persistence. No preloaded books or synthetic progress. */
async function records<T>(page: Page, collection: string): Promise<T[]> {
  return page.evaluate(
    (key) =>
      new Promise<T[]>((resolve, reject) => {
        const request = indexedDB.open('unbound_core_db');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const store = db.transaction('records', 'readonly').objectStore('records');
          const rows = store.index('by_collection').getAll(IDBKeyRange.only(key));
          rows.onsuccess = () => resolve(rows.result.map((r) => r.payload));
          rows.onerror = () => reject(rows.error);
          db.close();
        };
      }),
    collection,
  );
}

async function currentBook(page: Page) {
  return (await records<BookRecord>(page, 'books'))[0];
}

async function captureCanonRequests(page: Page) {
  const bodies: string[] = [];
  await page.route('**/__dev_proxy*', async (route) => {
    const target = new URL(route.request().url()).searchParams.get('target') || '';
    if (target.endsWith('/models')) {
      return route.fulfill({ json: { data: [{ id: 'lighthouse' }] } });
    }
    if (!target.endsWith('/chat/completions')) return route.abort();
    bodies.push(route.request().postData() || '');
    const token = JSON.stringify({
      choices: [{ delta: { content: '船正在靠岸。' } }],
    });
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `data: ${token}\n\ndata: [DONE]\n\n`,
    });
  });
  await page.goto('/');
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-endpoint-url').fill('https://lighthouse.invalid/v1');
  await page.getByTestId('input-model-name').fill('lighthouse');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByTestId('model-route-item')).toContainText('lighthouse');
  return bodies;
}

async function checkCanonRequest(page: Page, bodies: string[], count: number) {
  const opening = page.getByTestId('theater-turn').first();
  await expect(opening).toBeVisible();
  const first = await opening.innerText();
  expect.soft(first.includes('号灯塔发出了光'), 'known passage in opening').toBe(true);
  expect.soft(/同章远端密信|次章密信/.test(first), 'no future passage in opening').toBe(false);
  await page.getByTestId('input-theater-action').fill('灯塔的光下有鲸骨银壶吗？');
  await page.getByTestId('btn-send-action').click();
  await expect(page.getByTestId('theater-stage')).toContainText('船正在靠岸。');
  expect(bodies).toHaveLength(count);
  const sent = bodies[count - 1];
  const readOnlySection = sent.split('【防穿帮保密红线')[0];
  expect.soft(sent.includes('【原著已读参考'), 'real recall block in request').toBe(true);
  expect
    .soft(/同章远端密信|次章密信/.test(readOnlySection), 'no future passage in read-so-far section')
    .toBe(false);
  if (sent.includes('【防穿帮保密红线')) {
    expect
      .soft(sent.includes('角色不得未卜先知'), 'guarded backstage carries anti-spoiler rule')
      .toBe(true);
  }
}

async function openReader(page: Page, format: 'txt' | 'epub') {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByTestId('input-import-book').setInputFiles({
    name: '灯塔.' + format,
    mimeType: format === 'txt' ? 'text/plain' : 'application/epub+zip',
    buffer:
      format === 'txt'
        ? Buffer.from(['第一章', ...paragraphs, '第二章', second].join('\r\n'))
        : makeEpub(),
  });
  await page.getByTestId('btn-open-book').click();
  if (format === 'epub') {
    const frame = page.getByTestId('epub-section-frame-0');
    await expect(frame.contentFrame().locator('h1')).toHaveText('第一章');
    await expect.poll(() => frame.evaluate((el) => el.clientHeight)).toBeGreaterThan(1200);
    await expect(page.getByTestId('epub-section-frame-1').contentFrame().locator('p')).toHaveText(
      second,
    );
  } else {
    await expect(page.locator('.ub-receipt-chapter').last()).toContainText(second);
  }
}

async function distillInWorkshop(page: Page, expectPreviousChapter: boolean) {
  const book = await currentBook(page);
  await page.getByTestId('tab-tavern').click();
  await page.getByTestId('workshop-view-list').click();
  await page.getByTestId('workshop-worldbook').click();
  await page.getByTestId('distill-canon').click();
  await page.getByTestId('distill-select').selectOption(book.id);
  await page.getByTestId('distill-preview').click();
  const preview = page.getByTestId('distill-result');
  await expect(preview).toContainText('号灯塔发出了光');
  await expect(preview).not.toContainText('次章密信');
  if (!expectPreviousChapter) await expect(preview).not.toContainText('同章远端密信');
  expect(await records(page, 'tavern_worldbooks')).toHaveLength(0);
  await page.getByTestId('distill-save').click();
  await expect(page.getByTestId('wb-entries-editor')).toBeVisible();
  const saved = await records(page, 'tavern_worldbooks');
  expect(saved).toHaveLength(1);
  const snapshot = JSON.stringify(saved);
  expect(snapshot).toContain('号灯塔发出了光');
  expect(snapshot).not.toContain('次章密信');
  if (expectPreviousChapter) expect(snapshot).toContain('同章远端密信');
  else expect(snapshot).not.toContain('同章远端密信');
  expect((await currentBook(page)).progress).toEqual(book.progress);
}

for (const format of ['txt', 'epub'] as const) {
  test(`stage3 ${format} · both reader and shelf handoffs keep opening and live recall inside the same marker`, async ({
    page,
  }) => {
    const bodies = await captureCanonRequests(page);
    await openReader(page, format);
    const receipt = page.getByTestId(
      format === 'txt' ? 'txt-reader-content' : 'epub-receipt-scroll',
    );
    await receipt.evaluate((el) => {
      el.scrollTop = 830;
    });
    await expect
      .poll(async () => (await currentBook(page)).progress.readAnchor?.format)
      .toBe(format);
    const book = await currentBook(page);
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-enter-theater-from-reader').click();
    await checkCanonRequest(page, bodies, 1);

    await clickMainTab(page, 'tab-bookshelf');
    await page
      .getByTestId('btn-book-more-' + book.id)
      .first()
      .click();
    await page.getByRole('menuitem', { name: '从此处入戏' }).click();
    await checkCanonRequest(page, bodies, 2);
    const saved = await records<{ canon: CanonHandoff }>(page, 'theater_sessions');
    expect(saved).toHaveLength(2);
    for (const { canon } of saved) {
      expect(canon.readAnchor).toEqual(book.progress.readAnchor);
      expect(canon.excerpt).not.toMatch(/同章远端密信|次章密信/);
    }
  });

  test(`stage3 ${format} · first viewport provides opening context but cannot be distilled as completed`, async ({
    page,
  }) => {
    const bodies = await captureCanonRequests(page);
    await openReader(page, format);
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-enter-theater-from-reader').click();
    await checkCanonRequest(page, bodies, 1);
    await page.getByTestId('btn-open-theater-drawer').click();
    await page.getByTestId('drawer-tab-bank').click();
    await page.getByTestId('btn-distill-canon-wb').click();
    await expect(page.getByTestId('distill-wb-notice')).toContainText('没有可确认的已读正文');
    expect(await records(page, 'tavern_worldbooks')).toHaveLength(0);
  });

  test(`stage3 ${format} · distills only the text already scrolled past, despite loaded future chapters`, async ({
    page,
  }) => {
    await openReader(page, format);
    const receipt = page.getByTestId(
      format === 'txt' ? 'txt-reader-content' : 'epub-receipt-scroll',
    );
    await receipt.evaluate((el) => {
      el.scrollTop = 830;
    });
    await expect
      .poll(async () => (await currentBook(page)).progress.readAnchor?.format)
      .toBe(format);
    expect((await currentBook(page)).progress.chapterIndex).toBe(0);
    await page.getByLabel('返回书架').click();
    await distillInWorkshop(page, false);
  });
}

async function watchPaginationErrors(page: Page) {
  // Chromium emits ResizeObserver failures as window errors without a JS Error.
  // Observe both browser events without suppressing either one.
  return page.evaluateHandle(() => {
    const errors: string[] = [];
    window.addEventListener('error', (event) => errors.push(event.message));
    window.addEventListener('unhandledrejection', (event) => errors.push(String(event.reason)));
    return errors;
  });
}

test('stage3 EPUB · a resize before the chapter body exists leaves pagination and the read marker usable', async ({
  page,
}) => {
  await openReader(page, 'epub');
  const errors = await watchPaginationErrors(page);
  await page.getByTestId('btn-toggle-reader-hud').click();
  await page.getByTestId('btn-toggle-epub-flow').click();
  await expect.poll(async () => (await currentBook(page)).progress.cfi).toBeTruthy();
  // Reproduce the exact ResizeObserver ordering seen in the continuous-to-page
  // transition. A new document has a root but its body is still being parsed.
  // Keep Foliate's renderer and iframe intact and restore the native getter even
  // when the old renderer throws. A healthy render must still work afterwards.
  await page.locator('foliate-view').evaluate((el) => {
    const renderer = (
      el as HTMLElement & {
        renderer: { getContents(): { doc: Document }[]; render(): void };
      }
    ).renderer;
    const doc = renderer.getContents()[0].doc;
    Object.defineProperty(doc, 'body', { configurable: true, value: null });
    try {
      renderer.render();
    } finally {
      Reflect.deleteProperty(doc, 'body');
    }
    renderer.render();
    if (!doc.body.style.margin) throw new Error('Current document was not columnized');
  });
  const first = (await currentBook(page)).progress.cfi;
  expect((await currentBook(page)).progress.readAnchor).toBeNull();
  await page.keyboard.press('PageDown', { delay: 180 });
  await expect.poll(async () => (await currentBook(page)).progress.cfi).not.toBe(first);
  await expect.poll(async () => (await currentBook(page)).progress.readAnchor?.format).toBe('epub');
  // Compare with the live renderer, independent of the engine's type metrics.
  const nextLine = await page.locator('foliate-view').evaluate((el) => {
    const visible = (el as HTMLElement & { lastLocation: { range: Range } }).lastLocation.range;
    return visible.toString().match(/\d+ 号灯塔发出了光/)?.[0];
  });
  expect(nextLine).toBeTruthy();
  await page.getByRole('button', { name: '← 书架' }).click();
  await distillInWorkshop(page, false);
  expect(JSON.stringify(await records(page, 'tavern_worldbooks'))).not.toContain(nextLine);
  expect(await errors.jsonValue()).toEqual([]);
});

test('stage3 EPUB · a paginated opening can use the visible page without completing it', async ({
  page,
}) => {
  const bodies = await captureCanonRequests(page);
  await openReader(page, 'epub');
  await page.getByTestId('btn-toggle-reader-hud').click();
  await page.getByTestId('btn-toggle-epub-flow').click();
  await expect
    .poll(() =>
      page
        .locator('foliate-view')
        .evaluate((el) =>
          (el as HTMLElement & { lastLocation?: { range: Range } }).lastLocation?.range.toString(),
        ),
    )
    .toContain('号灯塔发出了光');
  await page.getByTestId('btn-enter-theater-from-reader').click();
  await checkCanonRequest(page, bodies, 1);
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-bank').click();
  await page.getByTestId('btn-distill-canon-wb').click();
  await expect(page.getByTestId('distill-wb-notice')).toContainText('没有可确认的已读正文');
  expect(await records(page, 'tavern_worldbooks')).toHaveLength(0);
});

for (const exit of ['shelf', 'scroll'] as const) {
  test(`stage3 EPUB · page turn and chapter jump then ${exit} keep distillation safe without late errors`, async ({
    page,
  }) => {
    await openReader(page, 'epub');
    const errors = await watchPaginationErrors(page);
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-toggle-epub-flow').click();
    await expect.poll(async () => (await currentBook(page)).progress.cfi).toBeTruthy();
    const first = (await currentBook(page)).progress.cfi;
    // Keep a single key down through Foliate's short turn lock before opening the TOC.
    await page.keyboard.press('PageDown', { delay: 180 });
    await expect.poll(async () => (await currentBook(page)).progress.cfi).not.toBe(first);
    await page.getByTestId('btn-toggle-toc').click();
    await page.getByTestId('reader-toc').getByRole('button', { name: '第二章' }).click();
    await expect
      .poll(async () => (await currentBook(page)).progress)
      .toMatchObject({
        chapterTitle: '第二章',
        chapterIndex: 1,
      });
    if (exit === 'scroll') {
      await page.getByTestId('btn-toggle-reader-hud').click();
      await page.getByTestId('btn-toggle-epub-flow').click();
      await expect(page.getByTestId('epub-receipt-scroll')).toBeVisible();
      await page.getByRole('button', { name: '← 书架' }).click();
    } else {
      await page.getByLabel('返回书架').click();
    }
    await distillInWorkshop(page, true);
    expect(await errors.jsonValue()).toEqual([]);
  });
}

test('stage3 EPUB · closing while opening the first page leaves the book reusable', async ({
  page,
}) => {
  await openReader(page, 'epub');
  const errors = await watchPaginationErrors(page);
  await page.getByTestId('btn-toggle-reader-hud').click();
  // Close with the actual back control at the first possible moment, before
  // the local archive has finished opening, independent of browser / disk speed.
  await page.evaluate(() => {
    const watcher = new MutationObserver(() => {
      if (!document.querySelector('foliate-view')) return;
      watcher.disconnect();
      document.querySelector<HTMLButtonElement>('.ub-reader-hud-top button')?.click();
    });
    watcher.observe(document.body, { childList: true, subtree: true });
  });
  await page.getByTestId('btn-toggle-epub-flow').click();
  await page.getByTestId('btn-open-book').click();
  // Persisted paginated mode reopens cleanly and produces a valid CFI
  await expect.poll(async () => (await currentBook(page)).progress.cfi).toBeTruthy();
  await page.getByTestId('btn-toggle-reader-hud').click();
  await page.getByTestId('btn-toggle-epub-flow').click();
  await expect(page.getByTestId('epub-section-frame-0').contentFrame().locator('h1')).toHaveText(
    '第一章',
  );
  await page.getByRole('button', { name: '← 书架' }).click();
  await expect(page.getByTestId('book-card')).toBeVisible();
  expect(await errors.jsonValue()).toEqual([]);
});

test('stage3 theater · later reading never advances the fixed handoff during distillation', async ({
  page,
}) => {
  await openReader(page, 'txt');
  await page.getByTestId('txt-reader-content').evaluate((el) => {
    el.scrollTop = 830;
  });
  await expect.poll(async () => (await currentBook(page)).progress.readAnchor?.format).toBe('txt');
  await page.getByTestId('btn-toggle-reader-hud').click();
  await page.getByRole('button', { name: '从此处入戏' }).click();
  await expect(page.getByTestId('input-theater-action')).toBeVisible();
  await clickMainTab(page, 'tab-bookshelf');
  await page.getByTestId('btn-open-book').click();
  await page.getByTestId('btn-toggle-reader-hud').click();
  await page.getByTestId('btn-toggle-toc').click();
  await page.getByTestId('reader-toc').getByRole('button', { name: '第二章' }).click();
  await expect.poll(async () => (await currentBook(page)).progress.chapterIndex).toBe(1);
  await page.getByLabel('返回书架').click();
  await clickMainTab(page, 'tab-theater');
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-bank').click();
  await page.getByTestId('btn-distill-canon-wb').click();
  await expect(page.getByTestId('distill-wb-notice')).toContainText('已保存世界书');
  const saved = await records(page, 'tavern_worldbooks');
  expect(saved).toHaveLength(1);
  expect(JSON.stringify(saved)).toContain('号灯塔发出了光');
  expect(JSON.stringify(saved)).not.toMatch(/同章远端密信|次章密信/);
  expect((await currentBook(page)).progress.chapterIndex).toBe(1);
});

test('stage3 theater · a transient file read failure is isolated and can be retried without a rewrite', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByTestId('tab-theater').click();
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('btn-new-session').click();
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-bank').click();
  await page.getByTestId('input-databank-title').fill('临港信笺');
  await page.getByTestId('input-databank-content').fill('潮汐表要等明天。');
  // Reject one real file read after the document is written. All other database operations are untouched.
  await page.evaluate(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'files' && typeof key === 'string' && key.startsWith('bank/')) {
        IDBObjectStore.prototype.get = get;
        throw new Error('transient read');
      }
      return get.call(this, key);
    };
  });
  await page.getByTestId('btn-add-databank').click();
  await expect(page.getByTestId('toggle-databank')).toBeDisabled();
  await expect(page.getByTestId('databank-content')).toContainText('已暂停召回');
  const original = await records(page, 'story_data_bank');
  await page.getByTestId('btn-reread-databank').click();
  await expect(page.getByTestId('toggle-databank')).toBeEnabled();
  await expect(page.getByTestId('toggle-databank')).toBeChecked();
  await expect(page.getByTestId('databank-content')).toContainText('潮汐表要等明天。');
  expect(await records(page, 'story_data_bank')).toEqual(original);
});
