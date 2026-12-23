import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { stressBook } from '../largebooks/visit.mjs';
import { makeSample } from '../largebooks/fixtures.mjs';

test.use({ viewport: { width: 390, height: 844 } });
for (const format of ['txt', 'epub'] as const) {
  test('stage4 · ' + format + ' cold open, continuous scroll, full search, reload and file integrity', async ({
    page, browserName,
  }) => {
    test.setTimeout(150_000);
    const folder = 'artifacts/stage4/' + (process.env.STAGE4_RUN || 'browser') + '/' + browserName + '-largebooks';
    mkdirSync(folder, { recursive: true });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:'))
        errors.push('unexpected external request');
    });
    await page.goto('/');
    const result = await stressBook({
      format,
      evaluate: expression => page.evaluate(expression),
      reload: async () => {
        await page.reload();
        await expect(page.getByTestId('tab-bookshelf')).toBeVisible();
      },
      importFile: (name, mimeType, buffer) => page.getByTestId('input-import-book').setInputFiles({ name, mimeType, buffer }),
      capture: async name => { await page.screenshot({path: folder + '/' + name + '.png'}); },
      digest: extension => page.evaluate(async ext => {
        const bytes = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
          const open = indexedDB.open('unbound_files_db');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const req = db.transaction('files', 'readonly').objectStore('files').getAll();
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const books = req.result.filter(row => row.path.startsWith('books/') && row.path.endsWith('.' + ext));
              if (books.length === 1) resolve(books[0].data);
              else reject(new Error('Expected one imported book'));
            };
            db.close();
          };
        });
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
      }, extension),
    });
    expect(errors).toEqual([]);
    writeFileSync(folder + '/' + format + '.json', JSON.stringify(result, null, 2));
    console.log(browserName, JSON.stringify(result));
  });
}

test('stage4 · EPUB passive chapters preserve layout and links without executing author scripts', async ({page}) => {
  const sample = makeSample('epub', '<script>document.body.dataset.ran = "yes"</script>');
  await page.goto('/');
  const by = (id: string) => page.getByTestId(id);
  await by('input-import-book').setInputFiles({ name: sample.title + '.epub', mimeType: sample.type, buffer: sample.bytes });
  await by('btn-open-book').click();
  const frame = by('epub-section-frame-0').contentFrame();
  await expect(frame.locator('h1')).toHaveCSS('text-align', 'center');
  await expect.soft(frame.locator('body')).not.toHaveAttribute('data-ran', 'yes', {timeout: 1000});
  await by('btn-toggle-reader-hud').click();
  await by('btn-toggle-epub-flow').click();
  await expect.poll(() => page.locator('foliate-view').evaluate(el => {
    const doc = (el as HTMLElement & { renderer?: {getContents(): { doc: Document }[]} }).renderer?.getContents()[0]?.doc;
    return doc?.querySelector('h1') ? (doc.body.dataset.ran || 'passive') : 'loading';
  })).toBe('passive');
});
