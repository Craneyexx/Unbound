import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR = path.resolve('artifacts/menu-logs/screenshots');

async function capture(page: Page, filename: string) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  await page.screenshot({ path: path.join(SHOT_DIR, filename), animations: 'disabled' });
}

async function assertNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
}

test('Decluttered 4-folio Stage Menu and standalone cross-story Request Log Center', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.route('**/__dev_proxy*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body:
        'data: ' +
        JSON.stringify({
          choices: [{ delta: { content: '潮声漫过青石堤岸，远处的灯塔缓缓扫过雨雾。' } }],
        }) +
        '\n\ndata: [DONE]\n\n',
    });
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // Configure a chat route so we generate a real logged request
  await clickMainTab(page, 'tab-settings', false);
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-endpoint-url').fill('https://mock-logs.invalid/v1');
  await page.getByTestId('input-model-name').fill('log-center-model');
  await page.getByTestId('btn-save-route').click();

  // Import a world book with keyword '灯塔' so Log Center renders structured hit cards
  await clickMainTab(page, 'tab-tavern', false, true);
  await page.getByTestId('workshop-worldbook').click();
  await page.getByTestId('input-import-worldbook').setInputFiles({
    name: '雾港志.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        name: '雾港志',
        entries: {
          0: {
            uid: 0,
            key: ['灯塔'],
            comment: '青石灯塔旧规',
            content: '每逢大雾，灯塔在子时连闪三下，提示暗礁已露出水面，渡船须原地抛锚。',
            constant: false,
            selective: false,
            order: 100,
            position: 0,
            disable: false,
          },
        },
      }),
    ),
  });
  await expect(page.getByTestId('tavern-wb-item')).toContainText('雾港志');

  // Start a story and complete 1 turn triggering the world book
  await clickMainTab(page, 'tab-theater', false);
  await page.getByTestId('btn-open-branches').click();
  await page.getByTestId('btn-new-session').click();
  await page.getByTestId('input-theater-action').fill('走到石堤尽头望向灯塔');
  await page.getByTestId('btn-send-action').click();
  await expect(page.getByTestId('theater-stage')).toContainText('远处的灯塔缓缓扫过雨雾');

  // 1. Open Stage Menu -> verify 4 balanced folio groups, NO logs tile inside grid
  await page.getByTestId('btn-open-theater-drawer').click();
  await expect(page.getByTestId('stage-menu-groups')).toBeVisible();
  await expect(page.getByTestId('stage-menu-group-cast-group')).toBeVisible();
  await expect(page.getByTestId('stage-menu-group-story-group')).toBeVisible();
  await expect(page.getByTestId('stage-menu-group-rules-group')).toBeVisible();
  await expect(page.getByTestId('stage-menu-group-cinema-group')).toBeVisible();
  await expect(page.getByTestId('drawer-tab-logs')).toHaveCount(0);
  await expect(page.getByTestId('btn-menu-open-log-center')).toBeVisible();
  await assertNoOverflow(page, 'desktop-paper-stage-menu');
  if (browserName === 'chromium') {
    await capture(page, '01-desktop-paper-stage-menu.png');
  }

  // Ink-Night Desktop Stage Menu screenshot
  if (browserName === 'chromium') {
    await page.getByTestId('btn-close-sheet').click();
    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.getByTestId('btn-open-theater-drawer').click();
    await capture(page, '02-desktop-ink-stage-menu.png');
    await page.getByTestId('btn-close-sheet').click();

    await page.getByTestId('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('btn-open-theater-drawer').click();
    await assertNoOverflow(page, 'mobile-paper-stage-menu');
    await capture(page, '03-mobile-paper-stage-menu.png');
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  // 2. Click footer link -> jumps directly to Workshop Compass standalone Log Center
  await page.getByTestId('btn-menu-open-log-center').click();
  await expect(page.getByTestId('workshop-compass-logs-host')).toBeVisible();
  await expect(page.getByTestId('request-log-center')).toBeVisible();
  await expect(page.getByTestId('log-center-session-filter')).toBeVisible();
  await expect(page.getByTestId('log-center-purpose-filter')).toBeVisible();
  await expect(page.getByTestId('request-log-item')).toHaveCount(1);
  // Structured worldbook hit card
  const hitCard = page.getByTestId('worldbook-hit-item').first();
  await expect(hitCard).toBeVisible();
  await expect(hitCard).toContainText('青石灯塔旧规');
  await expect(hitCard).toContainText('角色前');
  // Readable message stream by default
  await expect(page.getByTestId('log-message-card').first()).toBeVisible();
  await expect(page.getByTestId('request-payload')).toContainText('走到石堤尽头望向灯塔');
  if (browserName === 'chromium') {
    await capture(page, '04-desktop-paper-log-center.png');
  }

  // Test message role filter & keyword search
  await page.getByTestId('log-role-filter-user').click();
  await expect(page.getByTestId('log-message-card')).toHaveCount(1);
  await page.getByTestId('log-role-filter-all').click();
  await page.getByTestId('log-msg-search').fill('暗礁');
  await expect(page.getByTestId('log-message-card').first()).toContainText('渡船须原地抛锚');
  await page.getByTestId('log-msg-search').fill('');

  // Toggle to raw JSON view and back
  await page.getByTestId('log-view-raw').click();
  await expect(page.getByTestId('request-payload')).toContainText('"model": "log-center-model"');
  await page.getByTestId('log-view-messages').click();
  await expect(page.getByTestId('log-message-card').first()).toBeVisible();

  // Desktop Ink-Night Log Center capture
  if (browserName === 'chromium') {
    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await capture(page, '06-desktop-ink-log-center.png');
    await page.getByTestId('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
  }

  // Purpose filter works cleanly
  await page.getByTestId('log-filter-background').click();
  await expect(page.getByTestId('request-log-center')).toContainText('没有匹配的日志');
  await page.getByTestId('log-filter-narration').click();
  await expect(page.getByTestId('request-log-item')).toHaveCount(1);

  // Mobile Log Center capture
  if (browserName === 'chromium') {
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoOverflow(page, 'mobile-paper-log-center');
    await capture(page, '05-mobile-paper-log-center.png');
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  // 3. Also accessible from Settings -> Diagnostics -> 请求日志中心
  await clickMainTab(page, 'tab-settings', false);
  await page.getByTestId('settings-diagnostics').click();
  await page.getByTestId('diagnostics-tab-logs').click();
  await expect(page.getByTestId('request-log-center')).toBeVisible();
  await expect(page.getByTestId('request-log-item')).toHaveCount(1);

  expect(errors).toEqual([]);
});
