import { test, expect, type Page } from '@playwright/test';
import { lore, bankText, character, textBook } from '../workshop/fixtures.mjs';
import { clickMainTab } from './navHelper.js';
test.use({ viewport: { width: 390, height: 844 } });

function controls(page: Page) {
  const by = (s: string) => page.getByTestId(s);
  const tap = async (s: string) => {
    if (s.startsWith('tab-')) {
      await clickMainTab(page, s);
      return;
    }
    await by(s).click();
  };
  const fill = (s: string, v: string) => by(s).fill(v);
  const close = () => by('close-workshop-sheet').last().click();
  const json = async (id: string, v: unknown) => {
    await expect(by('btn-import-' + id)).toBeEnabled();
    await by('input-import-' + id).setInputFiles({
      name: id + '.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(v)),
    });
  };
  return { by, tap, fill, close, json };
}
async function snapshot(page: Page) {
  const { tap } = controls(page);
  await tap('tab-settings');
  await page.getByTestId('settings-vault-archive').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    tap('btn-export-archive-json'),
  ]);
  const { readFileSync } = await import('node:fs');
  return JSON.parse(readFileSync(await download.path(), 'utf8'));
}
async function withRoute(page: Page) {
  const { tap, fill, by } = controls(page);
  const sent: string[] = [];
  await page.route('**/__dev_proxy*', async (route) => {
    const raw = route.request().postData() || '';
    if (raw.includes('统一幕后场记总管')) {
      await route.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"choices":[{"delta":{"content":"{\\"dialogueSpeakers\\":{}}"}}]}\n\ndata: [DONE]\n\n',
      });
      return;
    }
    sent.push(raw);
    await route.fulfill({
      contentType: 'text/event-stream',
      body: 'data: {"choices":[{"delta":{"content":"潮水渐平。"}}]}\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await tap('tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await fill('input-endpoint-url', 'https://stage3.invalid/v1');
  await fill('input-model-name', 'local');
  await tap('btn-save-route');
  await expect(by('model-route-item')).toHaveCount(1);
  return sent;
}
test('stage3 changing an opening switches only the variables still owned by it', async ({
  page,
}) => {
  const { by, tap, json } = controls(page);
  await page.goto('/');
  await tap('tab-tavern');
  await json('card', {
    name: '摆渡人',
    first_mes: '{{setvar::方向::东}}东风',
    alternate_greetings: ['{{setvar::方向::西}}{{setvar::颜色::青}}西行'],
  });
  await tap('show-card');
  await tap('card-view-greeting');
  await tap('greeting-1');
  await tap('open-card-greeting');
  await expect(by('theater-stage')).toContainText('西行');
  await tap('btn-stage-greeting-next');
  await expect(by('theater-stage')).toContainText('东风');
  expect((await snapshot(page)).sessions[0].localVars).toEqual({ 方向: '东' });
  await page.reload();
  await tap('tab-theater');
  await tap('btn-stage-greeting-next');
  await expect(by('theater-stage')).toContainText('西行');
  expect((await snapshot(page)).sessions[0].localVars).toEqual({ 方向: '西', 颜色: '青' });
});

test('stage3 archive transfer preserves committed regex order, data scope, and no replaced compound sources', async ({
  page,
  browser,
}) => {
  const { by, tap, json, fill } = controls(page);
  await page.goto('/');
  await tap('tab-tavern');
  await json('card', character);
  await tap('btn-start-card-session');
  await expect(by('theater-stage')).toContainText('末班船');
  await tap('tab-tavern');
  await tap('workshop-regex');
  await json('regex', [
    { id: 'r1', scriptName: '成稿', findRegex: '乙', replaceString: '丙' },
    { id: 'r2', scriptName: '中间稿', findRegex: '甲', replaceString: '乙' },
  ]);
  await by('regex-up').nth(1).click();
  await expect(by('tavern-regex-item').first()).toContainText('中间稿');
  await tap('workshop-bank');
  await tap('new-bank');
  await fill('bank-title', '水纹');
  await fill('bank-content', bankText);
  await tap('bank-scope-session');
  await tap('save-bank');
  await expect(by('tavern-bank-item')).toHaveCount(1);
  const archive = await snapshot(page);
  const clean = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const copy = await clean.newPage();
    const c = controls(copy);
    await copy.goto(page.url());
    await c.tap('tab-settings');
    await copy.getByTestId('settings-vault-archive').click();
    await c
      .by('input-import-archive')
      .setInputFiles({
        name: '迁移.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(archive)),
      });
    await expect(c.by('archive-import-result')).toContainText('已导入');
    await copy.reload();
    await c.tap('tab-tavern');
    await c.tap('workshop-regex');
    await c.tap('open-trace');
    await c.fill('input-regex-test-sample', '甲');
    await expect.soft(c.by('regex-trace-result')).toContainText('最终结果：丙');
    await c.tap('workshop-bank');
    await expect.soft(c.by('tavern-bank-item')).toContainText('沈青崖');
    await c.tap('open-recall');
    await c.fill('recall-query', '渡口');
    await expect(c.by('bank-hit')).toContainText('三道水纹');
    await c.by('recall-session').selectOption('');
    await expect(c.by('bank-hit')).toHaveCount(0);
  } finally {
    await clean.close();
  }
});

test('stage3 edits cannot leak obsolete quick replies, rules or world entries on export', async ({
  page,
}) => {
  const { by, tap, fill, json, close } = controls(page);
  await page.goto('/');
  await tap('tab-tavern');
  await tap('workshop-qr');
  await json('qr', { label: '问路', message: 'PRIVATE_OLD', extension: { foo: 12 } });
  await tap('edit-qr');
  await by('workshop-sheet').locator('.wk-pills').getByText('问路').click();
  await fill('input-qr-message', '改写为问渡');
  await tap('btn-add-qr');
  await expect(by('workshop-sheet')).toHaveCount(0);
  await tap('export-qr');
  const quick = (await by('export-body').textContent())!;
  expect.soft(quick).not.toContain('PRIVATE_OLD');
  expect(JSON.parse(quick).qrList[0]).toMatchObject({
    message: '改写为问渡',
    extension: { foo: 12 },
  });
  await close();
  await tap('workshop-regex');
  await json('regex', { scriptName: '改稿', findRegex: '标题', replaceString: 'PRIVATE_RULE' });
  await tap('edit-regex');
  await fill('input-regex-replace', '题记');
  await tap('btn-add-regex');
  await expect(by('workshop-sheet')).toHaveCount(0);
  await tap('workshop-worldbook');
  await json('worldbook', lore);
  await tap('btn-expand-wb');
  await by('edit-entry').filter({ hasText: '旧信封口' }).click();
  await page.getByRole('button', { name: '删除旧信封口' }).click();
  await tap('confirm-workshop');
  await expect(by('wb-entry-row')).toHaveCount(2);
  await close();
  const text = JSON.stringify(await snapshot(page));
  expect(text).not.toMatch(/PRIVATE_OLD|PRIVATE_RULE|拆信前要先辨认|NEVER_EXPORT/);
  expect(text).toContain('改写为问渡');
  expect(text).toContain('edition');
});

test('stage3 a distilled book never silently enters an unrelated card session', async ({
  page,
}) => {
  const { by, tap, fill, close, json } = controls(page);
  const calls = await withRoute(page);
  await tap('tab-bookshelf');
  await by('input-import-book').setInputFiles({
    name: '水纹之谜.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(textBook),
  });
  await tap('btn-open-book');
  await expect(page.locator('.ub-receipt-chapter').last()).toContainText('未来篇章');
  await by('txt-reader-content').evaluate((el) => {
    el.scrollTop = 930;
  });
  await expect
    .poll(() => by('txt-reader-content').evaluate((el) => el.scrollTop))
    .toBeGreaterThan(900);
  await page.getByLabel('返回书架').click();
  await tap('tab-tavern');
  await tap('workshop-worldbook');
  await tap('distill-canon');
  await tap('distill-preview');
  await expect(by('distill-result')).toContainText('潮汐簿');
  await tap('distill-save');
  await expect(by('wb-entries-editor')).toBeVisible();
  await close();
  await tap('workshop-card');
  await json('card', { name: '修伞人', first_mes: '风停了。' });
  await tap('btn-start-card-session');
  await fill('input-theater-action', '我抬起头。');
  await tap('btn-send-action');
  await expect(by('theater-stage')).toContainText('潮水渐平');
  expect(calls).toHaveLength(1);
  expect(calls[0]).not.toMatch(/水纹之谜|潮汐簿|已读摘录/);
});

test('stage3 a failed refresh after commit cannot send a retired world book or repeat a write', async ({
  page,
}) => {
  const { by, tap, fill, json } = controls(page);
  const sent = await withRoute(page);
  await tap('tab-tavern');
  await json('card', character);
  await tap('btn-start-card-session');
  await expect(by('theater-stage')).toContainText('末班船');
  await tap('tab-tavern');
  await tap('workshop-worldbook');
  await json('worldbook', lore);
  const toggle = by('tavern-wb-item').getByRole('switch');
  await expect(toggle).toBeChecked();
  await page.evaluate(() => {
    const original = IDBIndex.prototype.getAll;
    const put = IDBObjectStore.prototype.put;
    IDBIndex.prototype.getAll = function (...args) {
      const range = args[0];
      if (range instanceof IDBKeyRange && range.lower === 'tavern_worldbooks') {
        IDBIndex.prototype.getAll = original;
        throw new DOMException('read failure', 'UnknownError');
      }
      return original.apply(this, args);
    };
    IDBObjectStore.prototype.put = function (data, ...args) {
      if (data.collection === 'tavern_worldbooks')
        sessionStorage.setItem(
          'lore-writes',
          String(Number(sessionStorage.getItem('lore-writes')) + 1),
        );
      return put.call(this, data, ...args);
    };
  });
  await toggle.click();
  await expect(by('tavern-workshop').getByRole('alert')).toContainText('重新读取');
  await tap('workshop-card');
  await expect(by('show-card')).toContainText('沈青崖');
  await expect(by('new-card')).toBeDisabled();
  await expect(by('tavern-workshop').getByRole('alert')).toContainText('重新读取');
  await tap('tab-theater');
  await fill('input-theater-action', '只写一次。');
  await tap('btn-send-action');
  await expect(by('input-theater-action')).toHaveValue('只写一次。');
  await expect(by('theater-status')).toContainText('未发出请求');
  expect(sent).toEqual([]);
  await tap('tab-tavern');
  await expect(by('tavern-workshop').getByRole('alert')).toContainText('重新读取');
  await tap('tab-theater');
  await tap('workshop-retry');
  await expect(by('workshop-retry')).toHaveCount(0);
  await expect(by('input-theater-action')).toHaveValue('只写一次。');
  await tap('btn-send-action');
  await expect(by('theater-stage')).toContainText('潮水渐平');
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toContain('回落三尺');
  expect(await page.evaluate(() => sessionStorage.getItem('lore-writes'))).toBe('1');
  await tap('tab-tavern');
  await tap('workshop-worldbook');
  await expect(toggle).not.toBeChecked();
});

test('stage3 preview, source row and chosen preset survive opening the editor with blank source rows', async ({
  page,
}) => {
  const { by, tap, fill, json, close } = controls(page);
  await page.goto('/');
  await tap('tab-tavern');
  await tap('workshop-preset');
  await tap('new-preset');
  await fill('input-new-preset-name', '回忆录');
  await tap('btn-create-preset');
  await expect(by('preset-view-preview')).toBeVisible();
  await close();
  await tap('workshop-card');
  await json('card', {
    name: '倾听者',
    first_mes: '',
    alternate_greetings: ['远景', '', '   ', '近景'],
  });
  await tap('show-card');
  await by('card-preset').selectOption({ label: '回忆录' });
  const y = () => by('card-view-greeting').evaluate((el) => el.getBoundingClientRect().top);
  const top = await y();
  await tap('card-view-greeting');
  await tap('greeting-1');
  await expect(by('greeting-preview')).toHaveText('近景');
  expect(await y()).toBeCloseTo(top, 0);
  await tap('edit-card');
  await tap('card-edit-opening');
  await expect(by('card-greeting-text')).toHaveValue('近景');
  await close();
  await expect(by('greeting-preview')).toHaveText('近景');
  await tap('edit-card');
  await tap('card-edit-opening');
  await fill('card-greeting-text', '近景特写');
  await tap('save-card');
  await expect(by('greeting-preview')).toHaveText('近景特写');
  await expect(by('card-preset').locator('option:checked')).toHaveText('回忆录');
  await tap('open-card-greeting');
  await expect(by('theater-stage')).toContainText('近景特写');
  const archive = await snapshot(page);
  expect(archive.characterCards[0].alternateGreetings).toEqual(['远景', '', '   ', '近景特写']);
  expect(archive.sessions[0].messages[0].swipes).toEqual(['远景', '近景特写']);
  expect(archive.sessions[0].presetId).toBe(
    archive.presets.find((p: { name: string }) => p.name === '回忆录').id,
  );
});

test('stage3 trace includes the active card after global rules without changing its stored script', async ({
  page,
}) => {
  const { by, tap, fill, json } = controls(page);
  await page.goto('/');
  await tap('tab-tavern');
  await json('card', character);
  await tap('btn-start-card-session');
  await expect(by('theater-stage')).toContainText('末班船');
  await tap('tab-tavern');
  await tap('workshop-regex');
  await json('regex', {
    scriptName: '改标签',
    findRegex: '/标记/g',
    replaceString: '〈旁白〉',
    placement: [2],
  });
  await expect(by('tavern-regex-item')).toHaveCount(1);
  await tap('open-trace');
  await fill('input-regex-test-sample', '标记星夜');
  await expect(by('trace-step')).toHaveCount(2);
  await expect(by('trace-step').last()).toContainText('[命中] 去除旁白标记');
  await expect(by('regex-trace-result')).toContainText('最终结果：星夜');
  await tap('trace-embedded');
  await expect(by('trace-step')).toHaveCount(1);
  await expect(by('regex-trace-result')).toContainText('最终结果：〈旁白〉星夜');
  await tap('trace-embedded');
  await tap('trace-mode-prompt');
  await expect(by('trace-step').last()).toContainText('仅限显示');
});

test('stage3 creating a branch holds the composer until its own draft is ready', async ({
  page,
}) => {
  const { by, tap, fill, json } = controls(page);
  await page.goto('/');
  await tap('tab-tavern');
  await json('card', character);
  await tap('btn-start-card-session');
  await expect(by('theater-stage')).toContainText('末班船');
  await fill('input-theater-action', '父支原稿');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, ...args) {
      const request = put.call(this, data, ...args);
      if (data.collection === 'theater_sessions' && data.payload.parentSessionId) {
        Object.defineProperty(request, 'onsuccess', {
          set(handler) {
            request.addEventListener('success', (event) =>
              setTimeout(() => handler.call(request, event), 800),
            );
          },
        });
      }
      return request;
    };
  });
  await tap('btn-turn-more');
  await tap('btn-fork-turn');
  await expect(by('input-theater-action')).toBeDisabled();
  await fill('input-theater-action', '仅子支可读');
  await expect(by('btn-open-branches')).toContainText('分支');
  await expect(by('input-theater-action')).toHaveValue('仅子支可读');
  await tap('tab-tavern');
  await tap('tab-theater');
  await expect(by('input-theater-action')).toHaveValue('仅子支可读');
  await tap('btn-open-branches');
  await by('branch-tree-node').first().click();
  await expect(by('input-theater-action')).toHaveValue('父支原稿');
});
