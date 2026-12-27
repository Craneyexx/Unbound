import { test, expect, type Page, type Locator } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { clickMainTab } from './navHelper.js';
import {
  portraitCard,
  bankText,
  character,
  lore,
  reply,
  rules,
  traceSample,
} from '../workshop/fixtures.mjs';

test.use({ viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('tab-tavern').click();
  await page.getByTestId('workshop-view-list').click();
  await expect(page.getByTestId('workshop-card')).toHaveAttribute('aria-selected', 'true');
});
function ui(page: Page) {
  const by = (id: string) => page.getByTestId(id);
  const tap = async (id: string) => {
    if (id.startsWith('tab-')) {
      await clickMainTab(page, id);
      return;
    }
    await by(id).click();
  };
  const top = () => page.locator('.wk-shade:not([aria-hidden])').getByTestId('workshop-sheet');
  const close = () => top().getByTestId('close-workshop-sheet').click();
  const fill = (id: string, value: string) => by(id).fill(value);
  const tab = (id: string) => tap('workshop-' + id);
  const upload = async (id: string, obj: unknown, name = id + '.json') => {
    // A native file picker cannot be opened while a prior write owns the sheet.
    await expect(top()).toHaveCount(0);
    await expect(by('btn-import-' + id)).toBeEnabled();
    await by('input-import-' + id).setInputFiles({
      name,
      mimeType: name.endsWith('.json') ? 'application/json' : 'text/plain',
      buffer: Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)),
    });
  };
  const exported = async (id: string, inside: Locator = top()) => {
    await inside.getByTestId('export-' + id).click();
    const value = (await by('export-body').textContent())!;
    expect(value).not.toContain('NEVER_EXPORT');
    await expect(by('btn-copy-' + id)).toBeVisible();
    await close();
    return JSON.parse(value);
  };
  const reload = async (id: string) => {
    await page.reload();
    await tap('tab-tavern');
    await tab(id);
  };
  return { by, tap, top, close, fill, tab, upload, exported, reload };
}
async function route(page: Page) {
  const { tap, by, fill } = ui(page);
  const calls: Array<{
    messages: Array<{ role: string; content: string }>;
    [key: string]: unknown;
  }> = [];
  await page.route('**/__dev_proxy*', async (r) => {
    const raw = r.request().postData() || '';
    if (raw.includes('统一幕后场记总管')) {
      await r.fulfill({
        contentType: 'text/event-stream',
        body: 'data: {"choices":[{"delta":{"content":"{\\"dialogueSpeakers\\":{}}"}}]}\n\ndata: [DONE]\n\n',
      });
      return;
    }
    calls.push(r.request().postDataJSON());
    const content = '【台词】「回响第' + calls.length + '次」';
    await r.fulfill({
      contentType: 'text/event-stream',
      body:
        'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n',
    });
  });
  await tap('tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await fill('input-endpoint-url', 'https://workshop.invalid/v1');
  await fill('input-model-name', 'workshop-local');
  await tap('btn-save-route');
  await expect(by('model-route-item')).toHaveCount(1);
  await tap('tab-tavern');
  return calls;
}
test('stage3 a card opens if its portrait falls back to a bookplate during a press', async ({
  page,
}) => {
  const { by, top, close } = ui(page);
  await by('input-import-card').setInputFiles({
    name: '船夫.png',
    mimeType: 'image/png',
    buffer: portraitCard(),
  });
  const cover = by('show-card');
  const portrait = cover.locator('img');
  await expect(portrait).toBeVisible();
  await cover.hover();
  await page.mouse.down();
  // Make the browser report a failed decode without changing the saved PNG.
  await portrait.evaluate((img: HTMLImageElement) => {
    img.src = 'data:image/png;base64,AAAA';
  });
  await expect(cover.locator('.wk-portrait > svg')).toBeVisible();
  await page.mouse.up();
  await expect(top()).toContainText('沈青崖');
  await expect(top().locator('.wk-portrait > img')).toBeVisible();
  await close();
  await expect(top()).toHaveCount(0);
});

test('stage3 portrait PNG and complete V2 copy survive device storage, chosen greeting and macro isolation', async ({
  page,
}) => {
  const { tap, fill, by, top, close, reload } = ui(page);
  await by('input-import-card').setInputFiles({
    name: '船夫.png',
    mimeType: 'image/png',
    buffer: portraitCard(),
  });
  const card = by('tavern-card-item');
  await expect(card).toContainText('V3');
  await expect(card).toContainText('世界书 2');
  await expect(card).toContainText('正则 1');
  await tap('show-card');
  await tap('card-view-inside');
  await expect(top()).toContainText('钥匙的来处');
  await expect(top()).toContainText('去除旁白标记');
  await tap('edit-card');
  for (const [key, value] of Object.entries({
    description: '航海记'.repeat(1500),
    personality: '从容冷静',
    scenario: '隔岸来信',
    mesExample: '“我等下一班。”',
  })) {
    await tap('field-' + key);
    await fill('card-field', value);
  }
  await tap('card-edit-opening');
  await fill('card-greeting-text', '{{setvar::方向::东}}东风');
  await tap('add-greeting');
  await fill('card-greeting-text', '{{setvar::方向::西}}{{char}}要去西岸');
  await tap('save-card');
  await expect(by('card-view-greeting')).toContainText('4');
  await close();
  await reload('card');
  await expect
    .poll(() => card.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(512);
  await tap('show-card');
  await tap('export-card');
  const [download] = await Promise.all([page.waitForEvent('download'), tap('download-card')]);
  const text = readFileSync(await download.path(), 'utf8');
  expect(text).not.toContain('NEVER_EXPORT');
  expect(text).not.toContain('data:image/');
  expect(JSON.parse(text)).toMatchObject({
    spec: 'chara_card_v2',
    binding: { vendor: '潮汐' },
    data: {
      description: '航海记'.repeat(1500),
      personality: '从容冷静',
      scenario: '隔岸来信',
      mes_example: '“我等下一班。”',
      extensions: { third_party: { ink: '松烟' } },
    },
  });
  expect(JSON.parse(text).data.alternate_greetings).toHaveLength(3);
  await close();
  await tap('card-view-greeting');
  await tap('greeting-3');
  await expect(by('greeting-preview')).toHaveText('沈青崖要去西岸');
  await tap('open-card-greeting');
  await expect(by('theater-stage')).toContainText('沈青崖要去西岸');
  await page.reload();
  await tap('tab-theater');
  await expect(by('theater-stage')).toContainText('沈青崖要去西岸');
  const data = await page.evaluate(
    async () =>
      new Promise<{
        messages: { swipes: string[]; swipeIndex: number }[];
        localVars: Record<string, string>;
      }>((resolve, reject) => {
        const r = indexedDB.open('unbound_core_db');
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result;
          const item = db
            .transaction('records')
            .objectStore('records')
            .index('by_collection')
            .get('theater_sessions');
          item.onsuccess = () => resolve(item.result.payload);
          item.onerror = () => reject(item.error);
          db.close();
        };
      }),
  );
  expect(data.localVars).toEqual({ 方向: '西' });
  expect(data.messages[0].swipes).toHaveLength(4);
  expect(data.messages[0].swipeIndex).toBe(3);
});

test('stage3 preset composition, custom role and all six parameters affect the wire request and round trip', async ({
  page,
}) => {
  const { tab, tap, fill, by, close, exported, upload, top } = ui(page);
  const calls = await route(page);
  await tab('preset');
  await tap('new-preset');
  await fill('input-new-preset-name', '叙事演练');
  await tap('btn-create-preset');
  await tap('btn-edit-prompt-main');
  await fill('textarea-edit-prompt', '当前地点：雾港');
  await tap('btn-save-prompt-edit');
  await tap('down-main');
  await expect(by('preset-prompt-row').nth(1)).toContainText('当前地点：雾港');
  await tap('up-main');
  await expect(by('preset-prompt-row').first()).toContainText('当前地点：雾港');
  await tap('btn-toggle-prompt-scenario');
  await tap('add-prompt');
  await fill('prompt-name', '回声');
  await tap('prompt-role-assistant');
  await fill('textarea-edit-prompt', '记下{{char}}的咳嗽声。');
  await tap('btn-save-prompt-edit');
  await tap('preset-sampling');
  const values = {
    temperature: 0.17,
    top_p: 0.78,
    top_k: 29,
    presence_penalty: -0.42,
    frequency_penalty: 0,
    max_tokens: 3800,
  };
  for (const [key, value] of Object.entries(values)) await fill('sampling-' + key, String(value));
  await tap('save-sampling');
  await expect(by('save-sampling')).toHaveCount(0);
  await tap('preset-view-preview');
  await fill('scan-dialogue', '开船。');
  await expect(by('scan-messages')).toContainText('开船。');
  await expect(by('scan-message').last()).toContainText('assistant');
  const preset = await exported('preset');
  expect(preset.prompts).toContainEqual(
    expect.objectContaining({ role: 'assistant', content: '记下{{char}}的咳嗽声。' }),
  );
  expect(JSON.stringify(preset.prompt_order)).toMatch(/"identifier":"scenario","enabled":false/);
  await close();
  await tab('card');
  await upload('card', character);
  await tap('show-card');
  await by('card-preset').selectOption({ label: '叙事演练' });
  await tap('open-card-greeting');
  await fill('input-theater-action', '开船。');
  await tap('btn-send-action');
  await expect(by('theater-stage')).toContainText('回响第1次');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject(values);
  expect(calls[0].messages).toContainEqual({ role: 'assistant', content: '记下沈青崖的咳嗽声。' });
  expect(calls[0].messages[0].content).toContain('当前地点：雾港');
  expect(JSON.stringify(calls[0])).not.toContain('暮潮暂歇');
  await tap('tab-tavern');
  await tab('preset');
  await fill('search-preset', '叙事演练');
  await by('tavern-preset-item')
    .getByRole('button', { name: /编排叙事演练/ })
    .click();
  await top().getByRole('button', { name: '删除叙事演练' }).click();
  await tap('confirm-workshop');
  await tap('tab-theater');
  await fill('input-theater-action', '再问一句');
  await tap('btn-send-action');
  // Pure Global mode: deleting the active global preset cleanly falls back to the default preset.
  await expect(by('theater-stage')).toContainText('回响第2次');
  expect(calls).toHaveLength(2);
  expect(JSON.stringify(calls[1])).not.toContain('当前地点：雾港');
});

test('stage3 world book trigger modes, matching evidence, placement and settings round trip', async ({
  page,
}) => {
  const { tab, by, tap, upload, fill, exported, close, reload } = ui(page);
  await tab('worldbook');
  await upload('worldbook', lore);
  await tap('btn-expand-wb');
  await by('edit-entry').filter({ hasText: '渡口暗号' }).click();
  await fill('wb-title', '灯语');
  await fill('input-wb-entry-keys', 'Pier,Jetty');
  await fill('input-wb-entry-content', '岸边有人答灯。');
  await tap('entry-view-trigger');
  await fill('wb-secondary', 'Silver，Wind');
  for (const v of ['AND_ANY', 'NOT_ALL', 'NOT_ANY', 'AND_ALL'])
    await by('wb-logic').selectOption(v);
  await tap('wb-case');
  await tap('wb-words');
  await fill('wb-scan-depth', '3');
  await tap('entry-view-position');
  for (const v of ['before_char', 'after_char', 'before_an', 'after_an', 'at_depth'])
    await by('wb-position').selectOption(v);
  await fill('wb-order', '137');
  await fill('wb-depth', '1');
  await tap('wb-role-user');
  await tap('btn-add-wb-entry');
  await expect(by('wb-entry-row').filter({ hasText: '灯语' })).toContainText('顺序 137');
  await close();
  await reload('worldbook');
  await tap('btn-expand-wb');
  await tap('world-view-scan');
  for (const text of ['pier Silver Wind', 'Piers Silver Wind', 'Pier Silver']) {
    await fill('scan-dialogue', text);
    await expect(by('scan-hit')).toHaveCount(1);
    await expect(by('scan-misses')).toContainText('灯语');
  }
  await expect(by('scan-misses')).toContainText('AND_ALL');
  await fill('scan-dialogue', 'Pier Silver Wind\n接下来怎么办？');
  await expect(by('scan-hit')).toHaveCount(2);
  await expect(by('scan-hit').last().locator('mark')).toHaveText([
    'Pier',
    '次 · Silver',
    '次 · Wind',
  ]);
  await expect(by('scan-hit').last()).toContainText('岸边有人答灯。');
  await tap('scan-view-messages');
  const messages = await by('scan-message').allTextContents();
  const index = messages.findIndex((m) => m.includes('岸边有人答灯。'));
  expect(index).toBeGreaterThan(0);
  expect(messages[index]).toContain('user');
  expect(messages[index + 1]).toContain('接下来怎么办？');
  const json = await exported('wb');
  expect(json.entries['7']).toMatchObject({
    uid: 7,
    key: ['Pier', 'Jetty'],
    keysecondary: ['Silver', 'Wind'],
    comment: '灯语',
    content: '岸边有人答灯。',
    selective: true,
    selectiveLogic: 3,
    caseSensitive: true,
    matchWholeWords: true,
    position: 4,
    order: 137,
    depth: 1,
    scanDepth: 3,
    vendor: { tint: 'olive' },
  });
  expect(json.extra).toEqual({ edition: '上卷' });
  await tap('world-view-entries');
  await by('edit-entry').filter({ hasText: '灯语' }).click();
  await tap('wb-kind-constant');
  await tap('btn-add-wb-entry');
  await tap('world-view-scan');
  await fill('scan-dialogue', '清晨');
  await expect(by('scan-hit')).toHaveCount(2);
  await expect(by('scan-hit').last()).toContainText('常驻');
});

test('stage3 regex editor and tracer preserve order and show literal, changed, unchanged, excluded and invalid steps', async ({
  page,
}) => {
  const { by, tab, upload, fill, tap, exported, reload } = ui(page);
  await tab('regex');
  await upload('regex', [...rules, { id: 'bad', scriptName: '无效规则', findRegex: '/[/g' }]);
  await by('edit-regex').filter({ hasText: '整理引语' }).click();
  // The shared two-column rule used to win after CSS bundling, clipping the
  // trim hint on phones. Check the actual field bounds before typing.
  const replace = await by('input-regex-replace').boundingBox();
  const trim = await by('input-regex-trim').boundingBox();
  expect(trim!.y).toBeGreaterThanOrEqual(replace!.y + replace!.height);
  expect(trim!.width).toBeCloseTo(replace!.width, 0);
  await fill('input-regex-trim', '云\n灰');
  await tap('regex-edit-scope');
  await tap('regex-placement-1');
  await tap('regex-placement-5');
  await tap('regex-placement-6');
  await fill('regex-min', '2');
  await fill('regex-max', '1');
  await expect(by('btn-add-regex')).toBeDisabled();
  await fill('regex-max', '9');
  await tap('btn-add-regex');
  await expect(by('btn-add-regex')).toHaveCount(0);
  await by('regex-up').nth(1).click();
  await expect(by('tavern-regex-item').first()).toContainText('整理引语');
  await reload('regex');
  const json = await exported(
    'rules',
    by('workshop-regex').locator('xpath=ancestor::div[@data-testid="tavern-workshop"]'),
  );
  expect(json[0]).toMatchObject({
    id: 'speaker',
    placement: [2, 1, 5, 6],
    trimStrings: ['云', '灰'],
    markdownOnly: true,
    minDepth: 2,
    maxDepth: 9,
  });
  expect(json[1].extra).toEqual({ vendor: '叶' });
  await tap('open-trace');
  await fill('input-regex-test-sample', traceSample);
  await expect(by('trace-step').first()).toContainText('minDepth 2');
  await fill('trace-depth', '2');
  await fill('input-regex-test-sample', '【台词】「灰云起」与「风落」<b>文字</b>');
  await expect(by('regex-trace-result')).toContainText('最终结果：“起”与“风落”<b>文字</b>');
  await expect(by('trace-step').first().locator('del')).toHaveText(['「灰云起」', '「风落」']);
  await expect(by('trace-step').first().locator('ins')).toHaveText(['“起”', '“风落”']);
  await expect(by('regex-trace-result').locator('b')).toHaveCount(0);
  for (const status of ['[命中]', '[未命中]', '[跳过]', '[无效]'])
    await expect(by('regex-trace-result')).toContainText(status);
  await tap('trace-mode-prompt');
  await expect(by('trace-step').first()).toContainText('仅限显示');
  await tap('trace-mode-display');
  await by('trace-placement').selectOption('6');
  await expect(by('trace-step').nth(1)).toContainText('作用域不匹配');
  await by('toggle-regex').first().click();
  await expect(by('trace-step').first()).toContainText('已停用');
  await tap('new-regex');
  await fill('input-regex-name', '有误');
  await fill('input-regex-find', '/[bad/');
  await expect(by('btn-add-regex')).toBeDisabled();
  await expect(page.getByText('正则表达式或修饰符无效', { exact: false }).last()).toBeVisible();
});

test('stage3 DataBank import review, tags, scope, pure mode and real paragraph recall', async ({
  page,
}) => {
  const { by, tap, tab, upload, fill, close, exported } = ui(page);
  const calls = await route(page);
  await upload('card', character);
  await tap('btn-start-card-session');
  await expect(by('theater-stage')).toContainText('末班船');
  await tap('tab-tavern');
  await tab('bank');
  await upload('bank', bankText, '南汀航路.md');
  await expect(by('tavern-bank-item')).toHaveCount(0);
  await tap('bank-scope-session');
  await fill('bank-tags', '水纹，潮汐，水纹');
  await tap('save-bank');
  await expect(by('tavern-bank-item')).toContainText('南汀航路');
  await expect(by('tavern-bank-item').locator('.wk-lines')).toContainText('旧日航路');
  await expect(by('tavern-bank-item').locator('.wk-lines')).not.toContainText('##');
  const json = await exported('bank', by('tavern-bank-item'));
  expect(json).toMatchObject({ tags: ['水纹', '潮汐'], scope: 'session', content: bankText });
  expect(json.sessionId).toBeTruthy();
  await tap('export-bank');
  await tap('export-format-md');
  await expect(by('btn-copy-bank')).toBeVisible();
  expect(await by('export-body').textContent()).toBe(bankText);
  const [markdown] = await Promise.all([page.waitForEvent('download'), tap('download-bank')]);
  expect(markdown.suggestedFilename()).toBe('南汀航路.md');
  expect(readFileSync(await markdown.path(), 'utf8')).toBe(bankText);
  await close();
  await tap('open-recall');
  await fill('recall-query', '渡口');
  await expect(by('bank-hit')).toContainText('三道水纹');
  await expect(by('bank-hit')).not.toContainText('修伞铺');
  await expect(by('bank-hit').locator('mark')).toHaveText('渡口');
  await by('recall-session').selectOption('');
  await expect(by('bank-hit')).toHaveCount(0);
  await close();
  await tap('toggle-bank');
  await tap('open-recall');
  await fill('recall-query', '渡口');
  await expect(by('bank-hit')).toHaveCount(0);
  await close();
  await tap('toggle-bank');
  await tap('edit-bank');
  await tap('bank-scope-global');
  await tap('save-bank');
  await expect(page.getByRole('alertdialog')).toContainText('改为全局');
  await page.keyboard.press('Escape');
  await tap('bank-scope-session');
  await tap('save-bank');
  await upload('bank', '绳结用来识别旧货。', '绳结.txt');
  await expect(by('bank-title')).toHaveValue('绳结');
  await tap('save-bank');
  await expect(by('tavern-bank-item')).toHaveCount(2);
  await page.reload();
  await tap('tab-theater');
  await fill('input-theater-action', '渡口');
  await tap('btn-send-action');
  await expect(by('theater-stage')).toContainText('回响第1次');
  expect(JSON.stringify(calls[0])).toContain('三道水纹');
  expect(JSON.stringify(calls[0])).not.toContain('修伞铺');
  await tap('btn-open-theater-drawer');
  await tap('drawer-tab-mode');
  await tap('toggle-pure-tavern');
  await tap('btn-close-sheet');
  await fill('input-theater-action', '渡口');
  await tap('btn-send-action');
  await expect(by('theater-stage')).toContainText('回响第2次');
  expect(JSON.stringify(calls[1])).not.toContain('三道水纹');
  expect(calls).toHaveLength(2);
});

test('stage3 legacy quick replies with colliding IDs stay inert and keep their own previews', async ({
  page,
}) => {
  const { by, tap, tab, upload, reload } = ui(page);
  await tab('qr');
  await upload('qr', {
    name: '旧版',
    quickReplyEnabled: true,
    quickReplySlots: [
      { id: 1, label: '问渡', mes: '何时启程？', enabled: true },
      { id: 1, label: '转场', mes: '/newchat', enabled: true },
      { id: 2, label: '搁置', mes: '停用', enabled: false },
    ],
  });
  await expect(by('tavern-notice')).toContainText('已导入 3 条快捷回复');
  await expect(by('preview-reply')).toHaveCount(3);
  await reload('qr');
  await expect(by('preview-reply')).toHaveCount(3);
  await by('preview-reply').nth(1).click();
  await expect(by('reply-excerpt')).toHaveText('/newchat');
  await tap('tab-theater');
  await tap('btn-toggle-suggestions');
  await expect(by('quick-reply-chip')).toHaveCount(2);
  await by('quick-reply-chip').nth(1).click();
  await expect(by('input-theater-action')).toHaveValue('/newchat');
});

test('stage3 tab searches, quick reply order, variable edit and offline export fallback', async ({
  page,
}) => {
  const { by, tab, fill, tap, upload, close, exported, top } = ui(page);
  const shelves = ['card', 'preset', 'worldbook', 'regex', 'qr', 'bank'];
  for (const key of shelves) {
    await tab(key);
    await fill('search-' + key, '只搜' + key);
    await expect(page.getByText('没有找到匹配项')).toBeVisible();
    await expect(by('new-' + key)).toBeVisible();
    await expect(by('btn-import-' + key)).toBeVisible();
  }
  for (const key of shelves) {
    await tab(key);
    await expect(by('search-' + key)).toHaveValue('只搜' + key);
  }
  await tab('qr');
  await upload('qr', reply);
  await tap('edit-qr');
  await top().getByRole('button', { name: '问渡' }).click();
  await top().getByRole('button', { name: '提前' }).click();
  await tap('btn-add-qr');
  const json = await exported('qr', by('tavern-qr-set'));
  expect(json.qrList[0].message).toContain('\n');
  expect(json.qrList[1].extra.css).toBe('color:inherit');
  await tap('workshop-vars');
  await tap('new-variable');
  await fill('var-key', '渡口');
  await fill('var-value', '上游');
  await tap('save-variable');
  await top()
    .getByRole('button', { name: /渡口.*上游/ })
    .click();
  await fill('var-value', '下游');
  await tap('save-variable');
  await expect(top()).toContainText('下游');
  await close();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    document.execCommand = () => false;
  });
  await tap('export-qr');
  await tap('btn-copy-qr');
  await expect(page.getByLabel('一键复制的内容')).toHaveValue(
    (await by('export-body').textContent())!,
  );
  await close();
  await by('workshop-qr').focus();
  await page.keyboard.press('ArrowRight');
  await expect(by('workshop-bank')).toBeFocused();
});

test('stage3 dirty editor and nested export trap focus, protect edits, and dismiss only the top sheet', async ({
  page,
}) => {
  const { tap, fill, by, top } = ui(page);
  await tap('new-card');
  await fill('card-name', '风荷');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(by('card-name')).toHaveValue('风荷');
  await tap('save-card');
  await tap('export-card');
  await expect(top()).toContainText('V2 JSON');
  await page.keyboard.press('Tab');
  await expect(top().getByTestId('close-workshop-sheet')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(top()).toContainText('风荷');
  await expect(by('export-card')).toBeFocused();
  await page.mouse.click(3, 3);
  await expect(by('workshop-sheet')).toHaveCount(0);
  await expect(by('tavern-card-item')).toHaveCount(1);
});
