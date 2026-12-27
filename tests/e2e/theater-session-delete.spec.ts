import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR = path.resolve('artifacts/theater-delete/screenshots');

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

async function setTheme(page: Page, preset: 'paper' | 'ink-night') {
  await clickMainTab(page, 'tab-settings', false);
  const label = preset === 'ink-night' ? /墨夜/ : /柔雾/;
  const btn = page.getByRole('button', { name: label }).first();
  await btn.waitFor({ state: 'visible', timeout: 8000 });
  await btn.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', preset);
}

async function importNamedStory(page: Page, charName: string, line: string) {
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

test('Theater Lobby & Branches story rename and deletion UX', async ({ page, browserName }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await clickMainTab(page, 'tab-theater', false);

  // Seed 3 stories via the real JSONL import flow in Branches sheet
  await importNamedStory(page, '雨夜渡口', '灯火映在湿冷的渡板上，远处传来第一声钟响。');
  await importNamedStory(page, '青铜旧肆', '掌柜将一枚残缺的铜钱推过柜台，低声说这东西认主。');
  await importNamedStory(page, '长街雾灯', '雾气漫过石桥栏杆，提灯人站在岔路口没有回头。');

  await page.getByTestId('btn-theater-back-lobby').click();
  await expect(page.getByTestId('theater-lobby')).toBeVisible();
  await expect(page.getByTestId('theater-lobby-hero')).toBeVisible();
  await expect(page.getByTestId('theater-lobby-session-item')).toHaveCount(2);
  await assertNoOverflow(page, 'mobile-paper-lobby');

  const leadMore = page.getByRole('button', { name: /管理故事：长街雾灯/ });
  const secondMore = page.getByRole('button', { name: /管理故事：青铜旧肆/ });
  await expect(leadMore).toBeVisible();
  await expect(secondMore).toBeVisible();

  if (browserName === 'chromium') {
    await capture(page, '01-mobile-paper-lobby-with-menus.png');
  }

  // Open popover on lead card and verify visual placement
  await leadMore.click();
  await expect(page.getByTestId('lobby-session-more-menu')).toBeVisible();
  await expect(page.getByTestId('menu-lobby-session-rename')).toBeVisible();
  await expect(page.getByTestId('menu-lobby-session-delete')).toBeVisible();
  if (browserName === 'chromium') {
    await capture(page, '02-mobile-paper-lobby-popover-open.png');
  }

  // Rename from Lobby popover
  await page.getByTestId('menu-lobby-session-rename').click();
  await expect(page.getByTestId('lobby-rename-session-modal')).toBeVisible();
  await page.getByTestId('input-lobby-rename-session').fill('长街雾灯·修订卷');
  await page.getByTestId('btn-lobby-confirm-rename-session').click();
  await expect(page.getByTestId('theater-lobby-hero')).toContainText('长街雾灯·修订卷');

  // Switch to Ink-Night theme and audit mobile Lobby
  if (browserName === 'chromium') {
    await setTheme(page, 'ink-night');
    await clickMainTab(page, 'tab-theater', false);
    await expect(page.getByTestId('theater-lobby')).toBeVisible();
    await assertNoOverflow(page, 'mobile-ink-lobby');
    await capture(page, '03-mobile-ink-lobby-with-menus.png');

    await setTheme(page, 'paper');
    await page.setViewportSize({ width: 1280, height: 800 });
    await clickMainTab(page, 'tab-theater', false);
    await expect(page.getByTestId('theater-lobby')).toBeVisible();
    await assertNoOverflow(page, 'desktop-paper-lobby');
    await capture(page, '04-desktop-paper-lobby-with-menus.png');
    await page.setViewportSize({ width: 390, height: 844 });
  }

  // Delete middle story directly from Lobby overflow menu
  await secondMore.click();
  await page.getByTestId('menu-lobby-session-delete').click();
  await expect(page.getByTestId('lobby-delete-session-modal')).toBeVisible();
  await page.getByTestId('btn-lobby-confirm-delete-session').click();
  await expect(page.getByTestId('theater-lobby-session-item')).toHaveCount(1);
  await expect(page.getByTestId('lobby-action-notice')).toContainText('青铜旧肆');

  // Reload and verify rename + deletion persisted
  await page.reload();
  await clickMainTab(page, 'tab-theater', false);
  if (!(await page.getByTestId('theater-lobby').isVisible())) {
    await page.getByTestId('btn-theater-back-lobby').click();
  }
  await expect(page.getByTestId('theater-lobby-hero')).toContainText('长街雾灯·修订卷');
  await expect(page.getByTestId('theater-lobby-session-item')).toHaveCount(1);
  await expect(page.getByTestId('theater-lobby-session-item').first()).toContainText('雨夜渡口');

  // Enter story -> fork a branch so branch tree shows parent + child, then open Branches sheet
  await page.getByTestId('theater-lobby-hero').click();
  await page.getByTestId('btn-turn-more').click();
  await page.getByTestId('btn-fork-turn').click();
  await expect(page.getByTestId('btn-open-branches')).toContainText('分支');
  await page.getByTestId('btn-open-branches').click();
  await expect(page.getByTestId('session-manage-section')).toBeVisible();
  await expect(page.getByRole('button', { name: '删除当前存档' })).toBeVisible();
  await expect(page.getByTestId('branch-tree-node')).toHaveCount(2);
  const parentNodeRow = page.getByTestId('branch-tree-node').filter({ hasNotText: '当前活页' }).first();
  await expect(parentNodeRow.getByRole('button', { name: '删除' })).toBeVisible();
  await assertNoOverflow(page, 'mobile-branches-sheet');

  if (browserName === 'chromium') {
    await capture(page, '05-mobile-paper-branches-visible-delete.png');
  }

  // Delete the non-current parent branch directly from the branch tree without switching into it
  await parentNodeRow.getByRole('button', { name: '删除' }).click();
  await parentNodeRow.getByRole('button', { name: '确认删除' }).click();
  await expect(page.getByTestId('branch-tree-node')).toHaveCount(1);
  await expect(page.getByTestId('session-manage-section')).toBeVisible();

  // Delete current branch via always-visible 管理当前存档 card -> switches to remaining story
  await page.getByRole('button', { name: '删除当前存档' }).click();
  await page.getByTestId('btn-confirm-delete-session').click();
  await expect(page.getByTestId('session-manage-section')).toBeHidden();
  await page.getByTestId('btn-open-branches').click();
  await expect(page.getByTestId('select-session').locator('option')).toHaveCount(1);

  // Delete the final story -> should cleanly close sheet and return to empty Lobby
  await page.getByRole('button', { name: '删除当前存档' }).click();
  await page.getByTestId('btn-confirm-delete-session').click();
  await expect(page.getByTestId('theater-lobby')).toBeVisible();
  await expect(page.getByTestId('theater-lobby-hero')).toHaveCount(0);

  expect(errors).toEqual([]);
});
