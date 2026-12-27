import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR = path.resolve('artifacts/global-settings/screenshots');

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

async function importStory(page: Page, charName: string, line: string) {
  const importFromLobby = page.getByTestId('btn-lobby-import-jsonl');
  if (await importFromLobby.isVisible()) {
    await importFromLobby.click();
  } else if (!(await page.getByTestId('input-import-jsonl').isVisible())) {
    await page.getByTestId('btn-open-branches').click();
  }
  await page.getByTestId('input-import-jsonl').setInputFiles({
    name: `${charName}.jsonl`,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      [
        { character_name: charName, user_name: '我', chat_metadata: { variables: {} } },
        { name: charName, is_user: false, mes: line },
      ]
        .map((row) => JSON.stringify(row))
        .join('\n'),
    ),
  });
  await expect(page.getByTestId('theater-stage')).toContainText(line);
}

test('Global preset & compat toggles sync live across all Theater stories, Workshop, and reload', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // 1. Create a second preset in Workshop and set it as global
  await clickMainTab(page, 'tab-tavern', false, true);
  await page.getByTestId('workshop-preset').click();
  await expect(page.getByTestId('tavern-preset-item')).toHaveCount(1);
  await page.getByTestId('new-preset').click();
  await page.getByTestId('input-new-preset-name').fill('全局星轨预设');
  await page.getByTestId('btn-create-preset').click();
  await expect(page.getByTestId('btn-desk-set-global-preset')).toBeVisible();
  await page.getByTestId('btn-desk-set-global-preset').click();
  await expect(page.getByTestId('desk-global-active-badge')).toBeVisible();
  await page.keyboard.press('Escape');

  const customPresetCard = page.getByTestId('tavern-preset-item').filter({ hasText: '全局星轨预设' });
  await expect(customPresetCard).toHaveAttribute('data-global-active', 'true');
  await expect(customPresetCard.getByTestId('preset-global-active-badge')).toBeVisible();
  await assertNoOverflow(page, 'mobile-paper-workshop-presets');
  if (browserName === 'chromium') {
    await capture(page, '01-mobile-paper-presets-global.png');
  }

  // 2. Seed two independent stories in Theater
  await clickMainTab(page, 'tab-theater', false);
  await importStory(page, '松涛驿站', '风声掠过屋檐，案头茶水微凉。');
  await importStory(page, '旧港钟楼', '雾灯亮起，潮水拍打着青石栈道。');

  // Verify Lobby status row shows the global active preset
  await page.getByTestId('btn-theater-back-lobby').click();
  await expect(page.getByTestId('theater-hub-status-row')).toContainText('全局星轨预设');

  // 3. Enter Story B (旧港钟楼), open 扮演与预设 -> verify global preset & pure-tavern toggle
  await page.getByTestId('theater-lobby-hero').click();
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-mode').click();
  await expect(page.getByTestId('stage-global-settings-hint')).toBeVisible();
  await expect(page.getByTestId('select-global-preset').locator('option:checked')).toHaveText(
    '全局星轨预设',
  );
  if (browserName === 'chromium') {
    await capture(page, '02-mobile-paper-stage-global-prefs.png');
  }

  // Toggle Pure Tavern Mode ON globally from inside Story B
  await page.getByTestId('toggle-pure-tavern').click();
  await page.getByTestId('btn-close-sheet').click();
  await expect(page.getByTestId('mode-badge')).toContainText('纯酒馆');

  // 4. Switch to Story A (松涛驿站) -> verify Pure Tavern Mode & preset BOTH took effect immediately!
  await page.getByTestId('btn-theater-back-lobby').click();
  await page.getByTestId('theater-lobby-session-item').filter({ hasText: '松涛驿站' }).click();
  await expect(page.getByTestId('theater-stage')).toContainText('风声掠过屋檐');
  await expect(page.getByTestId('mode-badge')).toContainText('纯酒馆');

  // 5. Go to Settings -> Workshop Extensions -> confirm live-synced ON, turn OFF globally
  await clickMainTab(page, 'tab-settings', false);
  await page.getByTestId('settings-go-workshop-extensions').click();
  await expect(page.getByTestId('switch-default-pure-tavern')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('select-compat-global-preset').locator('option:checked')).toHaveText(
    '全局星轨预设',
  );
  if (browserName === 'chromium') {
    await capture(page, '03-mobile-paper-extensions-global.png');
  }
  await page.getByTestId('switch-default-pure-tavern').click();
  await expect(page.getByTestId('switch-default-pure-tavern')).toHaveAttribute('aria-checked', 'false');

  // 6. Desktop Ink-Night screenshot check on Workshop Presets
  if (browserName === 'chromium') {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await clickMainTab(page, 'tab-tavern', false, true);
    await page.getByTestId('workshop-preset').click();
    await assertNoOverflow(page, 'desktop-ink-workshop-presets');
    await capture(page, '04-desktop-ink-presets-global.png');
    await page.setViewportSize({ width: 390, height: 844 });
  }

  // 7. Reload and verify persistence across Theater & Workshop
  await page.reload();
  await clickMainTab(page, 'tab-theater', false);
  if (!(await page.getByTestId('theater-lobby').isVisible())) {
    await page.getByTestId('btn-theater-back-lobby').click();
  }
  await expect(page.getByTestId('theater-hub-status-row')).toContainText('全局星轨预设');
  await page.getByTestId('theater-lobby-hero').click();
  await expect(page.getByTestId('mode-badge')).not.toContainText('纯酒馆');
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-mode').click();
  await expect(page.getByTestId('select-global-preset').locator('option:checked')).toHaveText(
    '全局星轨预设',
  );

  expect(errors).toEqual([]);
});
