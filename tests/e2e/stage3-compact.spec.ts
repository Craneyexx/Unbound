import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

async function geometry(page: Page, field?: string) {
  await expect
    .poll(() =>
      page.evaluate((field) => {
        const issues: string[] = [];
        const surface =
          document.querySelector('.wk-shade:not([aria-hidden]) .wk-sheet') ||
          document.querySelector('.wk-hub');
        if (!surface) return ['missing surface'];
        const vp = window.visualViewport;
        const width = vp?.width ?? innerWidth;
        const height = vp?.height ?? innerHeight;
        for (const el of [
          surface,
          document.documentElement,
          ...surface.querySelectorAll(
            '.wk-body,.wk-footer,.wk-sheet-header,.wk-shelves,.wk-toolbar,.wk-row,.wk-actions,.wk-media,.wk-segments',
          ),
        ]) {
          if (el.scrollWidth > el.clientWidth + 2)
            issues.push(el.className + ' spills by ' + (el.scrollWidth - el.clientWidth));
        }
        for (const el of surface.querySelectorAll('input,textarea,select')) {
          if (el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 16)
            issues.push('undersized field');
        }
        for (const el of surface.querySelectorAll('.wk-footer,.wk-sheet-header')) {
          const box = el.getBoundingClientRect();
          if (box.left < -1 || box.right > width + 1 || box.top < -1 || box.bottom > height + 1)
            issues.push('tool outside viewport');
        }
        if (field) {
          const active = surface.querySelector('[data-testid="' + field + '"]');
          const box = active?.getBoundingClientRect();
          const body = surface.querySelector('.wk-body')?.getBoundingClientRect();
          if (!box || !body || box.top < body.top - 1 || box.bottom > body.bottom + 1)
            issues.push('input covered');
        }
        return issues;
      }, field),
    )
    .toEqual([]);
}

test('stage3 clear · narrow and landscape sheets keep the editor visible as the viewport shrinks', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const by = (s: string) => page.getByTestId(s);
  const tap = (s: string) => by(s).click();
  await page.goto('/');
  await tap('tab-settings');
  await page.getByTestId('settings-appearance').click();
  await tap('btn-theme-clear');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
  await tap('tab-tavern');
  await tap('workshop-view-list');
  await expect(page.getByText('还没有角色卡')).toBeVisible();
  const folder =
    'artifacts/stage3/' + (process.env.STAGE3_RUN || 'browser') + '/' + browserName + '-compact';
  mkdirSync(folder, { recursive: true });
  const shoot = async (name: string) =>
    page.screenshot({ path: folder + '/clear-' + name + '.png' });
  await geometry(page);
  const introduction = await page.locator('.wk-empty p').boundingBox();
  const dock = await by('tab-theater').boundingBox();
  expect(introduction!.y + introduction!.height).toBeLessThan(dock!.y - 10);
  await shoot('welcome');
  await tap('new-card');
  const name = '远行者' + 'Traveler'.repeat(16);
  await by('card-name').fill(name);
  await geometry(page, 'card-name');
  await tap('card-edit-opening');
  const opening = '船在山脚下停靠。\n'.repeat(50) + '第一个人下了船。';
  await by('card-greeting-text').fill(opening);
  for (const [width, height] of [
    [390, 345],
    [844, 390],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    await geometry(page, 'card-greeting-text');
    await expect(by('save-card')).toBeInViewport();
    await expect(by('card-greeting-text')).toBeFocused();
    await expect(by('card-greeting-text')).toHaveValue(opening);
    await shoot('draft-' + width);
  }
  await tap('save-card');
  await expect(by('open-card-greeting')).toBeVisible();
  await geometry(page);
  await shoot('profile');
  await tap('close-workshop-sheet');
  await expect(by('tavern-card-item')).toContainText(name);
  for (const item of ['card', 'preset', 'worldbook', 'regex', 'qr', 'bank']) {
    await tap('workshop-' + item);
    await expect(by('btn-import-' + item)).toBeVisible();
    await geometry(page);
  }
  await tap('new-bank');
  await by('bank-title').fill('旅途');
  await by('bank-content').fill('抵岸，船夫离去。');
  await page.setViewportSize({ width: 844, height: 390 });
  await geometry(page, 'bank-content');
  await shoot('note');
  await tap('save-bank');
  await expect(by('tavern-bank-item')).toContainText('旅途');
  expect(errors).toEqual([]);
});
