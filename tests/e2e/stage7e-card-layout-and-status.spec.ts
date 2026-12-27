import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR =
  'C:\\Users\\78083\\.gemini\\antigravity\\brain\\042596b3-e68c-4384-ac1e-69094e63fd82\\scratch\\card-layout-audit';

async function capture(page: Page, filename: string) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  await page.screenshot({ path: path.join(SHOT_DIR, filename), fullPage: false });
}

test('Stage 7E layout regression: HTML card expand/collapse height, zero blank gap, .ub-turn transform settled, status dismiss, and Decision 2 toggle', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // Configure a local chat route so composer Send button is enabled for /echo status dismiss verification
  await clickMainTab(page, 'tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-route-label').fill('布局测试模型');
  await page.getByTestId('input-endpoint-url').fill('https://mock-layout.unbound.test/v1');
  await page.getByTestId('input-model-name').fill('mock-layout');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByText('布局测试模型').first()).toBeVisible();

  // Import a JSONL story containing a styled HTML card with a tall <details> disclosure
  await clickMainTab(page, 'tab-theater', false);
  const lobby = page.getByTestId('theater-lobby');
  if (!(await lobby.isVisible().catch(() => false))) {
    const backBtn = page.getByTestId('btn-theater-back-lobby');
    if (await backBtn.isVisible().catch(() => false)) {
      await backBtn.click();
    }
  }
  const lobbyBtn = page.getByTestId('btn-lobby-import-jsonl');
  if (await lobbyBtn.isVisible().catch(() => false)) {
    await lobbyBtn.click();
  } else {
    await page.getByTestId('btn-open-branches').click();
  }
  const cardHtml = `<!doctype html><html><head><style>
  html, body { min-height: 100vh; }
  .cat-oracle {
    width: 100%;
    box-sizing: border-box;
    padding: 14px 16px;
    border-radius: 14px;
    background: linear-gradient(135deg, #fff1f5 0%, #ffe4ec 100%);
    color: #4a2030;
    font-size: 14px;
    line-height: 1.6;
    border: 1px solid #f7c6d6;
  }
  .cat-oracle summary { font-weight: 700; cursor: pointer; }
  .cat-oracle p { margin: 8px 0 0; }
</style></head><body>
<div class="cat-oracle">
  <div><strong>CAT ORACLE · 神谕手札喵</strong></div>
  <details id="oracle-details">
    <summary>展开本轮事件链</summary>
    <p>【本轮事件链】：教室顶灯发出电流声，讲台上方一根灯管短暂闪烁半秒后恢复；月在座位上转笔；张伟用练习册挡住手机打游戏。</p>
    <p>杨间低头盯着屏幕，走廊尽头的声控灯忽然亮起。</p>
    <p>晚自习预备铃紧接着响彻整栋教学楼，教室里嘈杂的声音瞬间低了下去。</p>
    <p>前排高马尾女生悄悄回头看了月一眼，又飞快把目光收回到模拟卷上。</p>
    <p>窗外夜风吹动窗台边卷角的物理试卷，发出沙沙的轻响。</p>
  </details>
</div>
</body></html>`;

  await page.getByTestId('input-import-jsonl').setInputFiles({
    name: 'card-layout-test.jsonl',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      [
        JSON.stringify({ character_name: '神秘复苏', user_name: '月', chat_metadata: { variables: {} } }),
        JSON.stringify({
          name: '神秘复苏',
          is_user: false,
          mes: `傍晚六点二十，高三七班教室里安静下来。\n\n\`\`\`html\n${cardHtml}\n\`\`\`\n\n灯管发出轻轻的电流嗡鸣。`,
        }),
      ].join('\n'),
    ),
  });

  await expect(page.getByTestId('theater-stage')).toContainText('高三七班教室里安静下来');
  const cardWrap = page.getByTestId('sandboxed-html-card').first();
  await expect(cardWrap).toBeVisible({ timeout: 10_000 });

  // Wait for entrance animation to finish so transform must settle to 'none'
  await page.waitForTimeout(500);
  const turnTransform = await page.getByTestId('theater-turn').first().evaluate((el) => {
    return window.getComputedStyle(el).transform;
  });
  expect(turnTransform, '.ub-turn must release composited transform after settling').toBe('none');

  // Verify iframe spans full reading width on 390px mobile (not squeezed to 65%)
  const wrapBox = await cardWrap.boundingBox();
  expect(wrapBox).not.toBeNull();
  const iframe = cardWrap.locator('iframe');
  const collapsedBox = await iframe.boundingBox();
  expect(collapsedBox).not.toBeNull();
  expect(Math.abs((collapsedBox!.width) - (wrapBox!.width))).toBeLessThanOrEqual(2);
  expect(collapsedBox!.width).toBeGreaterThanOrEqual(320);

  // Measure actual card height inside iframe vs iframe outer height (no giant blank gap & zero scrollbar!)
  const frame = page.frameLocator('[data-testid="sandboxed-html-card"] iframe').first();
  const bodyOverflowY = await frame.locator('body').evaluate((el) =>
    window.getComputedStyle(el).overflowY,
  );
  expect(bodyOverflowY, 'SandboxedHtmlCard body must not spawn a vertical scrollbar').toBe('hidden');
  const collapsedContentH = await frame.locator('.cat-oracle').evaluate((el) =>
    Math.ceil(el.getBoundingClientRect().height),
  );
  expect(Math.abs(collapsedBox!.height - collapsedContentH)).toBeLessThanOrEqual(18);

  if (browserName === 'chromium') {
    await capture(page, '01-mobile-390-card-collapsed.png');
  }

  // Expand <details> -> iframe must grow cleanly without clipping
  await frame.locator('#oracle-details summary').click();
  await page.waitForTimeout(260);
  const expandedBox = await iframe.boundingBox();
  const expandedContentH = await frame.locator('.cat-oracle').evaluate((el) =>
    Math.ceil(el.getBoundingClientRect().height),
  );
  expect(expandedBox!.height).toBeGreaterThan(collapsedBox!.height + 100);
  expect(Math.abs(expandedBox!.height - expandedContentH)).toBeLessThanOrEqual(18);

  if (browserName === 'chromium') {
    await capture(page, '02-mobile-390-card-expanded.png');
  }

  // Collapse <details> again -> iframe must shrink right back (zero 350px blank gap!)
  await frame.locator('#oracle-details summary').click();
  await page.waitForTimeout(260);
  const recollapsedBox = await iframe.boundingBox();
  expect(Math.abs(recollapsedBox!.height - collapsedBox!.height)).toBeLessThanOrEqual(18);

  // Desktop 1280x800 (soft-mist & ink-night) card width & height remeasure check
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(300);
  const desktopWrapBox = await cardWrap.boundingBox();
  const desktopIframeBox = await iframe.boundingBox();
  expect(Math.abs(desktopIframeBox!.width - desktopWrapBox!.width)).toBeLessThanOrEqual(2);
  expect(desktopIframeBox!.width).toBeGreaterThan(500);
  if (browserName === 'chromium') {
    await capture(page, '03-desktop-1280-soft-mist.png');
    const inkBtn = page.getByRole('button', { name: '墨夜' }).first();
    if (await inkBtn.isVisible().catch(() => false)) {
      await inkBtn.click();
      await page.waitForTimeout(200);
    } else {
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'ink-night'));
      await page.waitForTimeout(150);
    }
    await capture(page, '05-desktop-1280-ink-night.png');
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'soft-mist'));
  }

  // Toggle Fate Dice -> verify Decision 2 moved cleanly into Model Routes with a 1-line summary bar
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-mode').click();
  await expect(page.getByTestId('fate-decision-summary-row')).toBeVisible();
  await expect(page.getByTestId('fate-decision-summary-row')).toContainText('本机情境判定');
  await expect(page.getByTestId('btn-go-decision-route')).toBeVisible();
  if (browserName === 'chromium') {
    await page.getByTestId('fate-decision-summary-row').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await capture(page, '04-mobile-390-decision2-settings.png');
  }
  await page.getByTestId('btn-close-sheet').click();

  // Verify STscript echo triggers compact status + dismiss × button cleanly clears it
  await page.getByTestId('input-theater-action').fill('/echo 简短测试提示');
  await page.getByTestId('btn-send-action').click();
  await expect(page.getByTestId('theater-status')).toContainText('简短测试提示');
  await page.getByTestId('btn-dismiss-status').click();
  await expect(page.getByTestId('theater-status')).toBeEmpty();

  // Verify the consolidated Decision 2 selector lives inside Compass Studio -> Model Routes
  await clickMainTab(page, 'tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await expect(page.getByTestId('feature-route-decision-tile')).toBeVisible();
  await expect(page.getByTestId('feature-route-decision')).toHaveValue('');
  if (browserName === 'chromium') {
    await page.getByTestId('feature-route-decision-tile').scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await capture(page, '06-mobile-390-model-routes-decision2.png');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(250);
    await capture(page, '07-desktop-1280-model-routes-decision2-paper.png');
    const inkBtn = page.getByRole('button', { name: '墨夜' }).first();
    if (await inkBtn.isVisible().catch(() => false)) {
      await inkBtn.click();
      await page.waitForTimeout(200);
    }
    await capture(page, '08-desktop-1280-model-routes-decision2-ink.png');
  }

  expect(errors, `unexpected pageerror: ${errors.join('; ')}`).toEqual([]);
});

test('Stage 7E draft clearing: card direct-send clears submitted draft while preserving mid-stream user edits', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  let releaseStream!: () => void;
  let streamStartedResolve!: () => void;
  let streamStarted = new Promise<void>((res) => {
    streamStartedResolve = res;
  });

  await page.route('**/__dev_proxy*', async (route) => {
    const reqUrl = new URL(route.request().url());
    const target = reqUrl.searchParams.get('target') ?? '';
    if (target.includes('/chat/completions')) {
      streamStartedResolve();
      await new Promise<void>((res) => {
        releaseStream = res;
      });
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body:
          'data: {"choices":[{"delta":{"content":"收到你的回应。"}}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
          'data: [DONE]\n\n',
      });
      return;
    }
    await route.continue();
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // Setup mock route
  await clickMainTab(page, 'tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-route-label').fill('草稿测试模型');
  await page.getByTestId('input-endpoint-url').fill('https://mock-draft.unbound.test/v1');
  await page.getByTestId('input-model-name').fill('mock-draft');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByText('草稿测试模型').first()).toBeVisible();

  await clickMainTab(page, 'tab-theater', false);
  const lobbyBtn = page.getByTestId('btn-lobby-import-jsonl');
  if (await lobbyBtn.isVisible().catch(() => false)) {
    await lobbyBtn.click();
  } else {
    await page.getByTestId('btn-open-branches').click();
  }

  const cardHtml = `<!doctype html><html><body>
  <button id="direct-choice" type="button">直接发送选项</button>
  <script>
    document.getElementById('direct-choice').addEventListener('click', function () {
      var ta = window.parent.document.getElementById('send_textarea');
      var btn = window.parent.document.getElementById('send_but');
      ta.value = '放下烤串压低声音试探杨间';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      btn.click();
      // Simulate delayed change event that must NOT repopulate host composer
      ta.dispatchEvent(new Event('change', { bubbles: true }));
    });
  </script>
  </body></html>`;

  await page.getByTestId('input-import-jsonl').setInputFiles({
    name: 'draft-clear-test.jsonl',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      [
        JSON.stringify({ character_name: '测试剧场', user_name: '月', chat_metadata: { variables: {} } }),
        JSON.stringify({
          name: '测试剧场',
          is_user: false,
          mes: `开场测试。\n\n\`\`\`html\n${cardHtml}\n\`\`\``,
        }),
      ].join('\n'),
    ),
  });

  const frame = page.frameLocator('[data-testid="sandboxed-html-card"] iframe').first();
  await expect(frame.locator('#direct-choice')).toBeVisible({ timeout: 10_000 });

  // Case 1: Card direct-send fills & submits synchronously -> host composer MUST be cleared!
  await frame.locator('#direct-choice').click();
  await streamStarted;
  await expect(page.getByTestId('input-theater-action')).toHaveValue('');
  releaseStream();
  await expect(page.getByTestId('theater-stage')).toContainText('收到你的回应。');
  await expect(page.getByTestId('input-theater-action')).toHaveValue('');

  // Case 2: Normal send where user edits a new draft mid-stream -> new draft MUST be preserved!
  streamStarted = new Promise<void>((res) => {
    streamStartedResolve = res;
  });
  await page.getByTestId('input-theater-action').fill('第一句已提交行动');
  await page.getByTestId('btn-send-action').click();
  await streamStarted;
  // Once saved (`onSaved`), composer clears; then user types a fresh next-turn draft while streaming
  await expect(page.getByTestId('input-theater-action')).toHaveValue('');
  await page.getByTestId('input-theater-action').fill('下一轮的新草稿');
  releaseStream();
  await expect(page.getByTestId('input-theater-action')).toHaveValue('下一轮的新草稿');

  expect(errors, `unexpected pageerror: ${errors.join('; ')}`).toEqual([]);
});
