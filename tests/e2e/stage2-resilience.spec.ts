import { test, expect, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { clickMainTab } from './navHelper.js';

const scene = readFileSync('tests/fixtures/stage2-scene.png');
const portraitPath = 'tests/fixtures/stage2-portrait.png';
function details(page: Page) {
  const by = (id: string) => page.getByTestId(id);
  const tap = async (id: string) => {
    if (id.startsWith('tab-')) {
      await clickMainTab(page, id);
      return;
    }
    await by(id).click();
  };
  const draft = by('input-theater-action');
  const panel = async (id: string) => {
    await tap('btn-open-theater-drawer');
    if (id === 'logs') {
      await tap('btn-menu-open-log-center');
      await expect(by('request-log-center')).toBeVisible();
      if (await by('log-filter-narration').isVisible().catch(() => false)) {
        await tap('log-filter-narration');
      }
      return;
    }
    await tap('drawer-tab-' + id);
  };
  const close = async () => {
    if (await by('request-log-center').isVisible().catch(() => false)) {
      await tap('tab-theater');
      return;
    }
    await tap('btn-close-sheet');
  };
  const idle = async () => {
    await expect(by('btn-open-theater-drawer')).toBeEnabled();
    await expect(draft).toBeEnabled();
  };
  const resume = async () => {
    await page.reload();
    await tap('tab-theater');
    await idle();
  };
  const send = async (text: string) => {
    await idle();
    await draft.fill(text);
    await tap('btn-send-action');
  };
  return { by, tap, draft, panel, close, idle, resume, send };
}
async function start(page: Page, respond: (route: Route, requestNo: number) => Promise<void>) {
  const { by, tap } = details(page);
  const requests: Record<string, unknown>[] = [];
  await page.route('**/__dev_proxy*', async (route) => {
    const raw = route.request().postData() || '';
    if (raw.includes('统一幕后场记总管')) {
      await reply(route, '{"dialogueSpeakers":{}}');
      return;
    }
    requests.push(route.request().postDataJSON());
    await respond(route, requests.length);
  });
  await page.goto('/');
  await tap('tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await by('input-endpoint-url').fill('https://test-stage.invalid/v1');
  await by('input-model-name').fill('test-model');
  await tap('btn-save-route');
  await expect(by('model-route-item')).toHaveCount(1);
  await tap('tab-theater');
  return requests;
}
async function reply(route: Route, content: string) {
  await route.fulfill({
    contentType: 'text/event-stream',
    body: 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n',
  });
}
async function importStory(page: Page, rows: unknown[]) {
  const { by, tap } = details(page);
  await tap('btn-open-branches');
  await by('input-import-jsonl').setInputFiles({
    name: '雾渡.jsonl',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      [
        {
          character_name: '守灯人',
          user_name: '我',
          chat_metadata: { variables: { 地点: '渡口' } },
        },
        ...rows,
      ]
        .map((x) => JSON.stringify(x))
        .join('\n'),
    ),
  });
  await expect(by('theater-turn')).toHaveCount(rows.length);
}

test('stage2 slow draft saves, cancelled reply and explicit resume never double-send', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Delay only the success notification. The request and transaction still go through real IndexedDB.
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, ...args) {
      const req = put.call(this, data, ...args);
      if (data.collection === 'theater_sessions' && data.payload.messages.length === 3) {
        Object.defineProperty(req, 'onsuccess', {
          set(handler) {
            req.addEventListener('success', (event) =>
              setTimeout(() => handler.call(req, event), 450),
            );
          },
        });
      }
      return req;
    };
  });
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls = await start(page, async (route, num) => {
    if (num === 2) await wait;
    await reply(route, ['第一夜，河灯浮起。', '迟到的旧回复。', '第三夜，月色清朗。'][num - 1]);
  });
  const { by, tap, draft, send, idle, resume, panel } = details(page);
  await send('第一次从空白页开场');
  await expect(by('theater-stage')).toContainText('第一夜');
  await idle();
  await expect(draft).toHaveValue('');
  await send('继续走向码头。');
  const next = '  回来时再谈。\n这是下一句  ';
  await draft.fill(next);
  await expect(by('btn-abort-stream')).toBeEnabled();
  await expect.poll(() => calls.length).toBe(2);
  await tap('btn-abort-stream');
  await expect(by('btn-resume-turn')).toBeVisible();
  await expect(draft).toHaveValue(next);
  await tap('btn-resume-turn');
  await expect(by('theater-stage')).toContainText('第三夜');
  release();
  await idle();
  await resume();
  await expect(draft).toHaveValue(next);
  await expect(by('theater-stage')).not.toContainText('迟到的旧回复');
  await expect(by('theater-turn')).toHaveCount(4);
  expect(calls).toHaveLength(3);
  const history = calls[2].messages as { role: string; content: string }[];
  expect(
    history.filter((m) => m.role === 'user' && m.content.includes('继续走向码头')),
  ).toHaveLength(1);
  expect(JSON.stringify(calls)).not.toContain('这是下一句');
  await panel('logs');
  await expect(by('request-log-item')).toHaveCount(3);
  await by('request-log-item').nth(1).click();
  await expect(by('request-log-section')).toContainText('已取消');
});

test('stage2 committed prose remains recoverable after derived memory storage fails', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    let fail = !sessionStorage.getItem('memory-failed');
    IDBObjectStore.prototype.put = function (data, ...args) {
      const ledger = data.collection === 'theater_sessions' && data.payload.memoryLedger;
      if (fail && ledger && ledger.revision > 1) {
        fail = false;
        sessionStorage.setItem('memory-failed', 'yes');
        throw new DOMException('test', 'QuotaExceededError');
      }
      return put.call(this, data, ...args);
    };
  });
  const calls = await start(page, async (route) => reply(route, '阿宁从我手里接过了铜钥匙。'));
  const { by, tap, send, panel, resume } = details(page);
  await send('拿出钥匙。');
  await expect(by('theater-status')).toContainText('正文已保存，衍生记录未能同步');
  await resume();
  await expect(by('theater-stage')).toContainText('阿宁从我手里接过了铜钥匙。');
  await panel('memory');
  await expect(by('memory-pending-item')).toHaveCount(1);
  await tap('btn-local-memory-recover');
  await expect(by('memory-fact-item')).toContainText('铜钥匙 → 阿宁');
  expect(calls).toHaveLength(1);
});

test('stage2 multiple sandbox writes are merged, a fork gets a fresh frame and a separate draft', async ({
  page,
}) => {
  const { by, tap, draft, panel, close, resume, idle } = details(page);
  await page.goto('/');
  await tap('tab-theater');
  await idle();
  const card =
    "<html><head></head><body><input id=\"local\"><button onclick=\"UnboundCardBridge.setVar('甲','第一值');UnboundCardBridge.setVar('乙','第二值')\">传回变量</button><button onclick=\"document.getElementById('result').textContent=UnboundCardBridge.getVar('天色')\">读取变量</button><output id=\"result\"></output></body></html>";
  await importStory(page, [{ mes: '渡口。\n\n' + card, name: '守灯人', is_user: false }]);
  const frame = page.frameLocator('iframe[sandbox="allow-scripts allow-same-origin"]');
  await frame.locator('#local').fill('父分支未提交的状态');
  await frame.getByText('传回变量').click();
  await panel('session');
  await expect(by('session-var-pill').filter({ hasText: '甲=第一值' })).toHaveCount(1);
  await expect(by('session-var-pill').filter({ hasText: '乙=第二值' })).toHaveCount(1);
  await tap('btn-toggle-var-editor');
  await by('input-var-key').fill('天色');
  await by('input-var-val').fill('大雨将至');
  await tap('btn-add-var');
  await expect(by('session-var-pill').filter({ hasText: '天色=大雨将至' })).toHaveCount(1);
  await close();
  await draft.fill('只属于父分支');
  await expect(frame.locator('#local')).toHaveValue('父分支未提交的状态');
  await frame.getByText('读取变量').click();
  await expect(frame.locator('#result')).toHaveText('大雨将至');
  await tap('btn-turn-more');
  await tap('btn-fork-turn');
  await expect(by('btn-open-branches')).toContainText('分支');
  await expect(frame.locator('#local')).toHaveValue('');
  await expect(draft).toHaveValue('');
  await draft.fill('子分支');
  await tap('btn-open-branches');
  const parent = by('select-session').locator('option').filter({ hasNotText: '分支' }).first();
  await by('select-session').selectOption((await parent.getAttribute('value'))!);
  await expect(draft).toHaveValue('只属于父分支');
  await resume();
  await expect(draft).toHaveValue('只属于父分支');
});

test('stage2 display-only rules, cancellation, local image retry and swipe-specific variants', async ({
  page,
}) => {
  test.setTimeout(65000);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    let fail = true;
    IDBObjectStore.prototype.put = function (data, ...args) {
      if (fail && data.collection === 'cinema_shots') {
        fail = false;
        throw new DOMException('test', 'QuotaExceededError');
      }
      return put.call(this, data, ...args);
    };
  });
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls = await start(page, async (route, n) => {
    if (n === 1) await waiting;
    await route.fulfill({ json: { data: [{ b64_json: scene.toString('base64') }] } });
  });
  const { by, tap, panel, close, resume } = details(page);
  await tap('tab-tavern');
  await tap('workshop-regex');
  await by('input-import-regex').setInputFiles({
    name: '隐去.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        scriptName: '仅在舞台隐去',
        findRegex: '/机密原稿/g',
        replaceString: '雾气',
        markdownOnly: true,
        placement: [2],
      }),
    ),
  });
  await expect(by('tavern-regex-item')).toContainText('仅在舞台隐去');
  await tap('tab-theater');
  await importStory(page, [
    {
      name: '守灯人',
      is_user: false,
      mes: '机密原稿漫过河岸。',
      swipes: ['机密原稿漫过河岸。', '晴天，骄阳当空。'],
      swipe_id: 0,
    },
  ]);
  await expect(by('theater-stage')).toContainText('雾气漫过河岸。');
  await tap('btn-direct-shot');
  await expect(by('cinema-source-excerpt')).toContainText('雾气漫过河岸。');
  await tap('btn-shoot');
  await expect.poll(() => calls.length).toBe(1);
  await tap('btn-cancel-shoot');
  release();
  await expect(by('cinema-notice')).toContainText('已停止');
  await tap('btn-shoot');
  await expect(by('btn-retry-cinema-save')).toBeEnabled({ timeout: 15000 });
  await tap('btn-retry-cinema-save');
  await expect(by('turn-cinema-shot')).toHaveCount(1, { timeout: 15000 });
  expect(calls).toHaveLength(2);
  for (const call of calls) {
    expect(call.prompt).toContain('雾气漫过河岸');
    expect(call.prompt).not.toContain('机密原稿');
  }
  await tap('btn-stage-greeting-next');
  await expect(by('theater-stage')).toContainText('晴天，骄阳当空。');
  await expect(by('turn-cinema-shot')).toHaveCount(0);
  await panel('gallery');
  await expect(by('cinema-gallery-shot')).toHaveCount(1);
  await close();
  await tap('btn-stage-greeting-prev');
  await expect(by('turn-cinema-shot')).toHaveCount(1);
  await resume();
  await expect(by('turn-cinema-shot')).toHaveCount(1);
  await tap('btn-turn-more');
  await tap('btn-edit-turn');
  await page.getByLabel('本幕正文').fill('山上雪纷纷。');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(by('theater-stage')).toContainText('山上雪纷纷。');
  await expect(by('turn-cinema-shot')).toHaveCount(0);
  await panel('gallery');
  await expect(by('cinema-gallery-shot')).toHaveCount(1);
  expect(calls).toHaveLength(2);
});

test('stage2 a portrait finishes loading between press and release without losing the click', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    let held = false;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (!held && this.name === 'files' && String(key).startsWith('cinema/')) {
        held = true;
        Object.defineProperty(request, 'onsuccess', {
          set(handler) {
            request.addEventListener('success', (event) => {
              (window as any).finishPortrait = () => handler.call(request, event);
            });
          },
        });
      }
      return request;
    };
  });
  const { by, tap, panel } = details(page);
  await page.goto('/');
  await tap('tab-theater');
  await importStory(page, [{ name: '守灯人', mes: '江边有人在等我。', is_user: false }]);
  await panel('cast');
  await tap('btn-new-cast');
  await by('input-cast-name').fill('掌灯人');
  await tap('btn-add-cast');
  await tap('btn-cast-portrait');
  await by('input-portrait-file').setInputFiles(portraitPath);
  const photo = page.getByRole('button', { name: '查看定妆原图' });
  await expect(photo).toBeEnabled();
  await page.waitForFunction(() => !!(window as any).finishPortrait);
  await expect(by('cast-portrait-img')).toHaveCount(0);
  await photo.hover();
  await page.mouse.down();
  await page.evaluate(() => (window as any).finishPortrait());
  await expect(by('cast-portrait-img')).toBeVisible();
  await page.mouse.up();
  await expect(by('cinema-lightbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(by('cinema-lightbox')).toHaveCount(0);
  await expect(by('btn-adopt-portrait')).toBeEnabled();
});

test('stage2 local portrait choice survives the lightbox and forking only inherits the adopted image', async ({
  page,
  browserName,
}) => {
  test.setTimeout(65000);
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: string[] = [];
  await page.route('**/__dev_proxy*', async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });
  const { by, tap, close, panel, resume } = details(page);
  await page.goto('/');
  await tap('tab-theater');
  await importStory(page, [{ name: '守灯人', mes: '江边有人在等我。', is_user: false }]);
  await panel('cast');
  await tap('btn-new-cast');
  await by('input-cast-name').fill('掌灯人');
  await tap('btn-add-cast');
  await tap('btn-cast-portrait');
  await by('input-portrait-file').setInputFiles('tests/fixtures/stage2-scene.png');
  await tap('btn-adopt-portrait');
  await expect(by('cinema-notice')).toContainText('已采用');
  await by('input-portrait-file').setInputFiles(portraitPath);
  await expect(by('portrait-version')).toHaveCount(2);
  await expect(by('btn-adopt-portrait')).toBeEnabled();
  await page.getByRole('button', { name: '查看定妆原图' }).click();
  const lightbox = by('cinema-lightbox');
  await expect
    .poll(() =>
      lightbox
        .locator('img')
        .evaluate((el: HTMLImageElement) => el.naturalWidth < el.naturalHeight),
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(lightbox).toHaveCount(0);
  await expect(by('btn-adopt-portrait')).toBeEnabled();
  await tap('btn-adopt-portrait');
  await expect(by('cinema-notice')).toContainText('已采用');
  await close();
  await tap('btn-turn-more');
  await tap('btn-fork-turn');
  await expect(by('btn-open-branches')).toContainText('分支');
  await panel('gallery');
  await expect(by('cinema-gallery-shot')).toHaveCount(1);
  await close();
  await tap('btn-open-branches');
  const parent = by('select-session').locator('option').filter({ hasNotText: '分支' }).first();
  await by('select-session').selectOption((await parent.getAttribute('value'))!);
  await tap('btn-open-branches');
  await page.getByText('管理当前存档').click();
  await page.getByRole('button', { name: '删除当前存档' }).click();
  await tap('btn-confirm-delete-session');
  await expect(by('btn-open-branches')).toContainText('分支');
  await resume();
  await tap('btn-open-character-deck');
  await expect(by('deck-portrait-img')).toBeVisible();
  await tap('btn-deck-portrait');
  await expect(by('cast-portrait-img')).toBeVisible();
  await expect(by('btn-adopt-portrait')).toHaveCount(0);
  await expect(by('portrait-version')).toHaveCount(0);
  await close();
  if (browserName === 'chromium') {
    await tap('tab-settings');
    await page.getByTestId('settings-vault-archive').click();
    const file = page.waitForEvent('download');
    await tap('btn-export-archive-json');
    const json = JSON.parse(readFileSync(await (await file).path(), 'utf-8'));
    expect(json.sessions).toHaveLength(1);
    expect(json.cinemaShots).toHaveLength(1);
    expect(json.cinemaShots[0].sessionId).toBe(json.sessions[0].id);
    expect(json.sessions[0].castDossiers[0].portraitFilePath).toBe(json.cinemaShots[0].filePath);
  }
  expect(requests).toEqual([]);
});

test('stage2 when the first write of a paid response fails, keep it and retry only local storage', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    let remainingFailures = 2;
    IDBObjectStore.prototype.put = function (data, ...args) {
      if (
        remainingFailures > 0 &&
        data.collection === 'theater_sessions' &&
        data.payload.messages.some((m: { role: string }) => m.role === 'assistant')
      ) {
        remainingFailures--;
        throw new DOMException('test', 'QuotaExceededError');
      }
      return put.call(this, data, ...args);
    };
  });
  const prose = '阿宁从我手里接过了铜钥匙。';
  const calls = await start(page, async (route) => reply(route, prose));
  const { by, tap, send, panel, resume } = details(page);
  await send('交给她一把钥匙。');
  const recovery = by('unsaved-turn');
  await expect(recovery).toContainText(prose);
  await expect(recovery).toContainText('未能保存');
  await expect(by('btn-retry-turn-save')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button', { name: '保留' }).click();
  await tap('btn-retry-turn-save');
  await expect(recovery).toContainText('仍未能保存');
  await tap('btn-retry-turn-save');
  await expect(recovery).toHaveCount(0);
  await expect(by('theater-turn')).toHaveCount(2);
  await resume();
  await expect(by('theater-stage')).toContainText(prose);
  await panel('memory');
  await expect(by('memory-fact-item')).toContainText('铜钥匙 → 阿宁');
  expect(calls).toHaveLength(1);
});

test('stage2 stale import or fork can finish without switching away from the new session', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, ...args) {
      const req = put.call(this, data, ...args);
      if (
        data.collection === 'theater_sessions' &&
        (data.payload.parentSessionId || data.payload.characterName === '迟到的旅客')
      ) {
        Object.defineProperty(req, 'onsuccess', {
          set(handler) {
            req.addEventListener('success', (event) => {
              (window as any).completeLateWrite = () => handler.call(req, event);
            });
          },
        });
      }
      return req;
    };
  });
  const { by, tap, draft, idle, close } = details(page);
  const waitForWrite = () => page.waitForFunction(() => Boolean((window as any).completeLateWrite));
  const complete = () =>
    page.evaluate(() => {
      (window as any).completeLateWrite();
      delete (window as any).completeLateWrite;
    });
  await page.goto('/');
  await tap('tab-theater');
  await idle();
  await importStory(page, [{ name: '守灯人', mes: '雾岸上有人。', is_user: false }]);
  await tap('btn-open-branches');
  await tap('btn-new-session');
  await expect(by('theater-turn')).toHaveCount(0);
  await draft.fill('另一条线的新草稿');
  await tap('btn-open-branches');
  const child = await by('select-session').inputValue();
  const parent = await by('select-session')
    .locator('option')
    .filter({ hasText: '守灯人' })
    .getAttribute('value');
  await by('input-import-jsonl').setInputFiles({
    name: '迟到.jsonl',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      '{"character_name":"迟到的旅客","user_name":"我"}\n{"name":"旅客","mes":"从北岸来。"}',
    ),
  });
  await waitForWrite();
  await close();
  await tap('btn-open-branches');
  await by('select-session').selectOption(parent!);
  await expect(by('theater-stage')).toContainText('雾岸上有人。');
  await complete();
  await tap('btn-open-branches');
  await expect(by('select-session').locator('option')).toHaveCount(3);
  await expect(by('select-session')).toHaveValue(parent!);
  await close();
  await tap('btn-turn-more');
  await tap('btn-fork-turn');
  await waitForWrite();
  await close();
  await tap('btn-open-branches');
  await by('select-session').selectOption(child);
  await expect(draft).toHaveValue('另一条线的新草稿');
  await complete();
  await tap('btn-open-branches');
  await expect(by('select-session').locator('option')).toHaveCount(4);
  await expect(by('select-session')).toHaveValue(child);
  await close();
  await expect(draft).toHaveValue('另一条线的新草稿');
});

test('stage2 the opening is atomic and local suggestions can prepare the next draft mid-stream', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, ...args) {
      const req = put.call(this, data, ...args);
      if (data.collection === 'theater_sessions' && data.payload.messages.length === 1) {
        Object.defineProperty(req, 'onsuccess', {
          set(handler) {
            req.addEventListener('success', (event) => {
              (window as any).finishOpening = () => handler.call(req, event);
            });
          },
        });
      }
      return req;
    };
  });
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls = await start(page, async (route) => {
    await waiting;
    await reply(route, '灯影浮动。');
  });
  const { by, tap, send, draft, idle, resume } = details(page);
  await send('伸手拢住烛火。');
  await page.waitForFunction(() => Boolean((window as any).finishOpening));
  await expect(by('btn-abort-stream')).toBeDisabled();
  expect(calls).toHaveLength(0);
  await page.evaluate(() => (window as any).finishOpening());
  await expect.poll(() => calls.length).toBe(1);
  await expect(by('btn-abort-stream')).toBeEnabled();
  await expect(draft).toHaveValue('');
  await tap('btn-toggle-suggestions');
  const suggestion = by('action-suggestion-chip').first();
  const text = await suggestion.innerText();
  await suggestion.click();
  await expect(draft).toHaveValue(text);
  release();
  await idle();
  await resume();
  await expect(draft).toHaveValue(text);
  expect(calls).toHaveLength(1);
});

test('stage2 copy exports retain unknown extensions and have an offline fallback without clipboard access', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(value: string) {
          (window as any).exported = value;
        },
      },
    });
  });
  const { by, tap, panel, close } = details(page);
  const copied = async (id: string) => {
    await tap(id);
    await expect(by(id)).toContainText('已复制');
    return page.evaluate(() => String((window as any).exported));
  };
  await page.goto('/');
  await tap('tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await by('input-endpoint-url').fill('https://test-stage.invalid/v1');
  await by('input-model-name').fill('test-model');
  await page.getByPlaceholder(/^API Key/).fill('test-key-never-export');
  await tap('btn-save-route');
  await expect(by('model-route-item')).toHaveCount(1);
  await tap('tab-settings');
  if (await by('settings-back').isVisible()) await tap('settings-back');
  await page.getByTestId('settings-appearance').click();
  await page.getByText('主题包导入与导出（JSON）').click();
  const theme = JSON.parse(await copied('btn-copy-theme'));
  expect(JSON.stringify(theme)).toContain('柔雾');
  await tap('tab-tavern');
  await tap('workshop-worldbook');
  await by('input-import-worldbook').setInputFiles({
    name: 'world.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        name: '灯塔',
        pluginData: { sample: '不要转换', 'Proxy-Authorization': 'Basic TESTHIDDEN' },
        entries: { 9: { uid: 9, key: ['渡口'], content: '不熄的灯', custom: 1 } },
      }),
    ),
  });
  await tap('export-wb');
  const world = await copied('btn-copy-wb');
  await tap('close-workshop-sheet');
  expect(world).not.toContain('TESTHIDDEN');
  expect(JSON.parse(world)).toMatchObject({
    pluginData: { sample: '不要转换' },
    entries: { 9: { uid: 9, key: ['渡口'], content: '不熄的灯', custom: 1 } },
  });
  await tap('tab-theater');
  await importStory(page, [
    {
      mes: '行至灯塔。',
      name: '守灯人',
      is_user: false,
      extra: { plugin: 'saved', 'Proxy-Authorization': 'Basic TESTHIDDEN' },
    },
  ]);
  await panel('recap');
  expect(await copied('btn-copy-recap')).toContain('行至灯塔');
  await close();
  await tap('btn-open-branches');
  await page.getByRole('button', { name: '复制记录' }).click();
  await expect(page.getByText('已复制')).toBeVisible();
  const jsonl = await page.evaluate(() => String((window as any).exported));
  expect(jsonl).toContain('"plugin":"saved"');
  expect(jsonl).not.toContain('TESTHIDDEN');
  await close();
  await tap('tab-settings');
  await page.getByTestId('settings-vault-archive').click();
  const bundle = await copied('btn-copy-archive-json');
  expect(bundle).toContain('行至灯塔');
  expect(bundle).not.toMatch(/test-key-never-export|TESTHIDDEN/);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.execCommand = () => false;
  });
  await tap('btn-copy-archive-json');
  const text = page.getByLabel('复制归档 JSON的内容');
  await expect(text).toBeVisible();
  expect(JSON.parse(await text.inputValue()).sessions).toEqual(JSON.parse(bundle).sessions);
  expect(await text.inputValue()).not.toContain('test-key-never-export');
});

test('stage2 a narrow cast editor keeps personal drafts, pending relationships, names and scrollable card backs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 600 });
  const { by, tap, panel, draft, close, resume, idle } = details(page);
  const edit = async (name: string) => {
    await by('cast-dossier-item').filter({ hasText: name }).getByTestId('btn-edit-cast').click();
    if (await by('btn-enter-cast-edit').isVisible().catch(() => false)) {
      await tap('btn-enter-cast-edit');
    }
  };
  await page.goto('/');
  await tap('tab-theater');
  await idle();
  await draft.fill('写到渡口，还没有决定下一步。');
  await tap('btn-open-character-deck');
  await page.getByRole('button', { name: '新建故事并添加人物' }).click();
  await tap('btn-new-cast');
  await by('input-cast-name').fill('阿姊');
  await by('input-cast-bio').fill('少年时读过那本书。\n'.repeat(300) + '尾页上还有一行小字。');
  await tap('btn-add-cast');
  await tap('btn-new-cast');
  await by('input-cast-name').fill('阿禾');
  await tap('cast-tab-relationships');
  await by('select-rel-target').selectOption({ index: 1 });
  await by('input-rel-label').fill('同窗');
  await tap('btn-add-cast');
  await expect(by('cast-editor')).toContainText('请先登记关系');
  await tap('btn-add-rel');
  await tap('btn-edit-rel');
  await by('input-rel-label').fill('昔日同窗');
  await tap('btn-add-cast');
  await expect(by('cast-editor')).toContainText('请先更新关系');
  await tap('btn-add-rel');
  await tap('btn-add-cast');
  await edit('阿姊');
  await by('input-cast-name').fill('阿芸');
  await tap('btn-add-cast');
  await close();
  await resume();
  await expect(draft).toHaveValue('写到渡口，还没有决定下一步。');
  await tap('btn-open-character-deck');
  await expect(by('deck-focused-detail')).toContainText('阿芸');
  await tap('btn-deck-flip');
  await expect(by('deck-card-back')).toContainText('少年时读过那本书');
  // Full 300-line bio lives in the expandable Character Codex sheet (card back stays concise at 2 lines)
  await tap('btn-deck-open-codex');
  await expect(by('character-codex-sheet')).toBeVisible();
  await expect(by('character-codex-sheet')).toContainText('尾页上还有一行小字。');
  await page.getByRole('button', { name: '关闭' }).click();
  await tap('btn-open-character-deck');
  await expect(by('deck-focused-detail')).toContainText('阿芸');
  await page.keyboard.press('ArrowRight');
  await expect(by('deck-focused-detail')).toContainText('阿禾');
  await expect(by('deck-relationship-labels')).toContainText('阿芸');
  await expect(by('deck-relationship-labels')).toContainText('昔日同窗');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Escape');
  await panel('cast');
  await edit('阿禾');
  await tap('cast-tab-relationships');
  await tap('btn-remove-rel');
  await tap('btn-add-cast');
  await close();
  await resume();
  await panel('cast');
  await edit('阿禾');
  await tap('cast-tab-relationships');
  await expect(by('cast-relationship')).toHaveCount(0);
  await expect(by('cast-relation-form')).toBeVisible();
});

test('stage2 long bank passages have full evidence, can be disabled and removed, and a new swipe only regenerates once', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await start(page, async (route, n) =>
    reply(route, n === 1 ? '前方有座纸桥。' : '这里多了一盏灯。'),
  );
  const { by, tap, idle, panel, close, resume, send } = details(page);
  await tap('btn-open-branches');
  await tap('btn-new-session');
  await idle();
  const content = '厚厚的旧册\n' + '记载一段往事。'.repeat(350) + '紫藤花码头是线索所在。';
  await panel('bank');
  await by('input-databank-title').fill('地方卷');
  await by('input-databank-content').fill(content);
  await tap('btn-add-databank');
  await tap('btn-expand-databank');
  await expect(by('databank-content')).toHaveText(content);
  await close();
  await send('去紫藤花码头。');
  await idle();
  await expect(by('theater-stage')).toContainText('前方有座纸桥。');
  expect(JSON.stringify(calls[0])).toContain('紫藤花码头是线索所在');
  await panel('logs');
  await expect(by('bank-hits-section')).toContainText('紫藤花码头是线索所在');
  await close();
  await panel('bank');
  await tap('toggle-databank');
  await expect(by('toggle-databank')).not.toBeChecked();
  await close();
  await resume();
  await tap('btn-regenerate');
  await idle();
  expect(JSON.stringify(calls[1])).not.toContain('紫藤花码头是线索所在');
  await expect(by('theater-stage')).toContainText('这里多了一盏灯。');
  await page.getByRole('button', { name: '上一候选' }).click();
  await expect(by('theater-stage')).toContainText('前方有座纸桥。');
  await panel('bank');
  await tap('btn-delete-databank');
  await tap('btn-confirm-delete-databank');
  await expect(by('databank-item')).toHaveCount(0);
  await close();
  await panel('session');
  await tap('btn-toggle-var-editor');
  await by('input-var-key').fill('日历');
  await by('input-var-val').fill('上元');
  await tap('btn-add-var');
  await tap('btn-delete-var');
  await tap('btn-confirm-delete-var');
  await expect(by('session-var-pill')).toHaveCount(0);
  await close();
  await by('btn-turn-more').last().click();
  await tap('btn-delete-turn');
  await tap('btn-confirm-delete-turn');
  await expect(by('theater-turn')).toHaveCount(1);
  await resume();
  await expect(by('theater-turn')).toHaveCount(1);
  expect(calls).toHaveLength(2);
});

test('stage2 non-streaming JSON keeps the original route and a malformed 200 never bills a backup', async ({
  page,
}) => {
  const calls = await start(page, async (route, n) => {
    if (n === 1)
      await route.fulfill({ json: { choices: [{ message: { content: '河面停着一弯月亮。' } }] } });
    else if (n === 2) await route.fulfill({ json: { message: 'private service response' } });
    else if (n === 3) await route.fulfill({ status: 503, body: 'busy' });
    else await reply(route, '河灯下游再会。');
  });
  const { by, tap, idle, send, panel, close } = details(page);
  await tap('tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await by('input-endpoint-url').fill('https://backup.invalid/v1');
  await by('input-model-name').fill('backup-model');
  await tap('btn-save-route');
  await expect(by('model-route-item')).toHaveCount(2);
  await page.getByTestId('assistance-fallback').click();
  await tap('tab-theater');
  await send('看看窗外。');
  await idle();
  await expect(by('theater-stage')).toContainText('河面停着一弯月亮。');
  expect(calls.map((c) => c.model)).toEqual(['test-model']);
  await send('接下来呢？');
  await idle();
  await expect(by('theater-status')).toContainText('未自动重发');
  expect(calls.map((c) => c.model)).toEqual(['test-model', 'test-model']);
  await panel('logs');
  await expect(by('request-log-section')).toContainText('未自动重发');
  await expect(by('request-log-section')).not.toContainText('private service response');
  await close();
  await tap('btn-resume-turn');
  await idle();
  await expect(by('theater-stage')).toContainText('河灯下游再会。');
  expect(calls.map((c) => c.model)).toEqual([
    'test-model',
    'test-model',
    'test-model',
    'backup-model',
  ]);
  await panel('logs');
  await expect(by('request-log-item')).toHaveCount(4);
});

test('stage2 failed turn edit keeps the text and an in-flight write blocks accidental double submission', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, ...args) {
      if (
        data.collection === 'theater_sessions' &&
        data.payload.messages[0]?.content === '修订正文。'
      ) {
        const app = window as any;
        app.editWrites = (app.editWrites ?? 0) + 1;
        if (app.editWrites === 1) throw new DOMException('test', 'QuotaExceededError');
        const req = put.call(this, data, ...args);
        Object.defineProperty(req, 'onsuccess', {
          set(handler) {
            req.addEventListener('success', (event) => {
              app.finishEdit = () => handler.call(req, event);
            });
          },
        });
        return req;
      }
      return put.call(this, data, ...args);
    };
  });
  const { by, tap, idle, resume } = details(page);
  await page.goto('/');
  await tap('tab-theater');
  await idle();
  await importStory(page, [{ name: '守灯人', mes: '初见。', is_user: false }]);
  await tap('btn-turn-more');
  await tap('btn-edit-turn');
  const text = page.getByLabel('本幕正文');
  await text.fill('修订正文。');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('alert')).toContainText('未能保存');
  await expect(text).toHaveValue('修订正文。');
  await page.getByRole('button', { name: '保存修改' }).click();
  await page.waitForFunction(() => Boolean((window as any).finishEdit));
  await expect(text).not.toBeEditable();
  await expect(page.getByRole('button', { name: '保存中…' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(text).toBeVisible();
  await page.evaluate(() => (window as any).finishEdit());
  await expect(by('theater-drawer')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).editWrites)).toBe(2);
  await resume();
  await expect(by('theater-stage')).toContainText('修订正文。');
});

test('stage2 imported multiline quick reply uses the same append and exact-block duplicate check as single-line choices', async ({
  page,
}) => {
  const { tap, by, draft, resume } = details(page);
  const requests: string[] = [];
  await page.route('**/__dev_proxy*', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto('/');
  await tap('tab-tavern');
  await tap('workshop-qr');
  await by('input-import-qr').setInputFiles({
    name: '夜渡.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        name: '夜渡',
        qrList: [{ label: '问渡', message: '望向渡口。\r\n“是最后一班吗？”' }],
      }),
    ),
  });
  await expect(by('tavern-qr-set')).toContainText('问渡');
  await tap('tab-theater');
  const initial = '  匆匆望向渡口。  ';
  const result = initial + '\n望向渡口。\n“是最后一班吗？”';
  await draft.fill(initial);
  await tap('btn-toggle-suggestions');
  await tap('quick-reply-chip');
  await expect(draft).toHaveValue(initial);
  await tap('btn-confirm-append-draft');
  await expect(draft).toHaveValue(result);
  await expect(by('quick-reply-chip')).toContainText('✓');
  await tap('quick-reply-chip');
  await expect(by('draft-append-banner')).toHaveCount(0);
  await resume();
  await expect(draft).toHaveValue(result);
  expect(requests).toEqual([]);
});

test('stage2 synthetic nonzero safe areas protect header, editor, sheet, hand and full image', async ({
  page,
}) => {
  test.setTimeout(50000);
  // Playwright's desktop engines report zero safe area. Keep the actual built CSS
  // and substitute only the four environment values, in both orientations.
  await page.route('**/*.css', async (route) => {
    const response = await route.fetch();
    const text = (await response.text()).replace(
      /env\(\s*safe-area-inset-(left|right|top|bottom)\s*(?:,\s*0(?:px)?)?\s*\)/g,
      'var(--fixture-$1,0px)',
    );
    await route.fulfill({ response, body: text });
  });
  const { by, tap, close, panel } = details(page);
  await page.goto('/');
  let inset = { left: 0, right: 0, top: 47, bottom: 34 };
  const orientation = async (portrait: boolean) => {
    inset = portrait
      ? { left: 0, right: 0, top: 47, bottom: 34 }
      : { left: 47, right: 47, top: 0, bottom: 21 };
    await page.setViewportSize(
      portrait ? { width: 390, height: 844 } : { width: 844, height: 390 },
    );
    await page.evaluate(
      (values) =>
        Object.entries(values).forEach(([k, v]) =>
          document.documentElement.style.setProperty('--fixture-' + k, v + 'px'),
        ),
      inset,
    );
  };
  const inside = async (...ids: string[]) => {
    for (const id of ids) {
      await expect(by(id)).toBeVisible();
      await expect
        .poll(
          () =>
            by(id).evaluate((el, safe) => {
              const r = el.getBoundingClientRect();
              return (
                r.left >= safe.left - 1 &&
                r.top >= safe.top - 1 &&
                r.right <= innerWidth - safe.right + 1 &&
                r.bottom <= innerHeight - safe.bottom + 1
              );
            }, inset),
          id + ' in visible safe area',
        )
        .toBe(true);
    }
  };
  await orientation(true);
  await tap('tab-theater');
  await importStory(page, [{ name: '乘舟人', mes: '人影在岸边。', is_user: false }]);
  await panel('cast');
  await tap('btn-new-cast');
  await by('input-cast-name').fill('青崖');
  await tap('btn-add-cast');
  await tap('btn-cast-portrait');
  await by('input-portrait-file').setInputFiles(portraitPath);
  await tap('btn-adopt-portrait');
  await expect(by('cinema-notice')).toContainText('已采用');
  await close();
  for (const portrait of [true, false]) {
    await orientation(portrait);
    await inside(
      'btn-theater-back-lobby',
      'btn-open-theater-drawer',
      'btn-open-branches',
      'input-theater-action',
      'btn-configure-model-inline',
    );
    await tap('btn-open-character-deck');
    await inside(
      'btn-close-deck',
      'btn-deck-call-speaker',
      'btn-deck-flip',
      'btn-deck-portrait',
      'deck-focused-detail',
    );
    await tap('btn-deck-portrait');
    await inside('btn-close-sheet', 'btn-sheet-back');
    await page.getByRole('button', { name: '查看定妆原图' }).click();
    await inside('btn-close-lightbox', 'btn-copy-image', 'btn-export-image');
    await page.keyboard.press('Escape');
    await close();
  }
});

test('stage2 slow rule writes cannot leave a stale tracer or lose the next rule', async ({
  page,
}) => {
  // Reproduce Android case 9. Hold the success callback, keeping the actual IndexedDB write.
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, ...args) {
      const req = put.call(this, data, ...args);
      if (data.collection === 'tavern_regex') {
        Object.defineProperty(req, 'onsuccess', {
          set(handler) {
            req.addEventListener('success', (event) => {
              window.addEventListener('release-rule', () => handler.call(req, event), {
                once: true,
              });
              document.body.dataset.pendingRule = 'true';
            });
          },
        });
      }
      return req;
    };
  });
  await page.goto('/');
  const { by, tap } = details(page);
  await tap('tab-tavern');
  await tap('workshop-regex');
  await tap('open-trace');
  await by('input-regex-test-sample').fill('[测]夜雨微凉');
  await tap('btn-run-regex-trace');
  await expect(by('regex-trace-result')).toContainText('最终结果：[测]夜雨微凉');
  await tap('new-regex');
  await by('input-regex-name').fill('清标签');
  await by('input-regex-find').fill('/\\[测\\]/g');
  await tap('btn-add-regex');
  await expect(page.locator('body')).toHaveAttribute('data-pending-rule', 'true');
  await expect(by('btn-run-regex-trace')).toBeDisabled();
  await expect(by('btn-add-regex')).toBeDisabled();
  await expect(by('regex-trace-result')).toHaveCount(0);
  await by('input-regex-name').fill('下一条');
  await by('input-regex-find').fill('临时草稿');
  await page.evaluate(() => window.dispatchEvent(new Event('release-rule')));
  await expect(by('tavern-regex-item')).toContainText('清标签');
  // Live tracing resumes behind the still-open, dirty editor when the write commits.
  await expect(by('regex-trace-result')).toContainText('最终结果：夜雨微凉');
  await expect(by('regex-trace-result')).toContainText('[命中] 清标签');
  await expect(by('input-regex-name')).toHaveValue('下一条');
  await expect(by('input-regex-find')).toHaveValue('临时草稿');
  await tap('close-workshop-sheet');
  await tap('confirm-workshop');
  await tap('btn-run-regex-trace');
  await expect(by('regex-trace-result')).toContainText('最终结果：夜雨微凉');
});

test('stage2 storage diagnostic shows progress and prevents a duplicate round trip', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, ...args) {
      const req = put.call(this, data, ...args);
      if (data.collection === 'm0_probe') {
        Object.defineProperty(req, 'onsuccess', {
          set(handler) {
            req.addEventListener('success', (event) => {
              window.addEventListener('finish-probe', () => handler.call(req, event), {
                once: true,
              });
              const marker = document.body.dataset;
              marker.probeWrites = String(Number(marker.probeWrites || 0) + 1);
            });
          },
        });
      }
      return req;
    };
  });
  await page.goto('/');
  const { tap, by } = details(page);
  await tap('tab-settings');
  await page.getByTestId('settings-diagnostics').click();
  const probe = by('btn-run-storage-probe');
  const result = by('storage-probe-result');
  await expect(probe).toBeEnabled();
  await expect(result).toContainText('尚未运行');
  await probe.click();
  await expect(page.locator('body')).toHaveAttribute('data-probe-writes', '1');
  await expect(probe).toBeDisabled();
  await expect(result).toContainText('正在核对');
  await probe.evaluate((el) => (el as HTMLButtonElement).click());
  await page.evaluate(() => window.dispatchEvent(new Event('finish-probe')));
  await expect(result).toContainText('全部通过');
  await expect(probe).toBeEnabled();
  await expect(page.locator('body')).toHaveAttribute('data-probe-writes', '1');
});
