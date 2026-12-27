import { expect, test, type Page } from '@playwright/test';
import { clickMainTab } from './navHelper.js';

async function enterStage(page: Page) {
  await page.goto('/');
  await page.getByTestId('tab-theater').click();
  await expect(page.getByTestId('input-theater-action')).toBeEnabled();
}

test('stage2 sheet keeps keyboard focus when a roster or editor replaces the focused button', async ({
  page,
}) => {
  await enterStage(page);
  const by = (id: string) => page.getByTestId(id);
  const menu = by('btn-open-theater-drawer');
  await menu.click();
  await by('btn-new-session').click();
  await expect(by('theater-drawer')).toHaveCount(0);
  await expect(menu).toBeEnabled();
  await menu.press('Enter');
  await by('drawer-tab-cast').press('Enter');
  await by('btn-new-cast').press('Enter');
  const sheet = page.getByRole('dialog', { name: '人物工作室' });
  await expect(sheet).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(by('btn-add-cast')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(by('btn-sheet-back')).toBeFocused();
  await by('btn-cancel-cast').press('Enter');
  await expect(sheet).toBeFocused();
  await menu.evaluate((element) => element.focus());
  await expect(sheet).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
});

test('stage2 read-back, speaker and long draft survive both resized and panned keyboards', async ({
  page,
}) => {
  const by = (id: string) => page.getByTestId(id);
  const draft = by('input-theater-action');
  await page.setViewportSize({ width: 390, height: 844 });
  await enterStage(page);
  await by('tab-settings').click();
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await by('input-endpoint-url').fill('https://offline-keyboard.invalid/v1');
  await by('input-model-name').fill('offline');
  await by('btn-save-route').click();
  await expect(by('model-route-item')).toHaveCount(1);
  await by('tab-theater').click();
  await by('btn-open-branches').click();
  const story = [
    { character_name: '阿宁', user_name: '我' },
    { name: '阿宁', is_user: false, mes: '已读到的旧信。\n\n'.repeat(36) + '最后一页。' },
  ];
  await by('input-import-jsonl').setInputFiles({
    name: '来信.jsonl',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(story.map((item) => JSON.stringify(item)).join('\n')),
  });
  await expect(by('theater-stage')).toContainText('最后一页');
  await by('btn-open-theater-drawer').click();
  await by('drawer-tab-cast').click();
  for (const name of ['沈青崖', '顾知秋', '苏明月']) {
    await by('btn-new-cast').click();
    await by('input-cast-name').fill(name);
    await by('btn-add-cast').click();
    await expect(by('cast-dossier-item').filter({ hasText: name })).toBeVisible();
  }
  // Plan A: enable explicit group chat mode to surface speaker chips
  await by('btn-sheet-back').click();
  await by('drawer-tab-mode').click();
  await by('toggle-group-chat-mode').click();
  await by('btn-close-sheet').click();
  const speaker = by('speaker-chip').last();
  await speaker.click();
  await expect(speaker).toHaveAttribute('aria-pressed', 'true');
  const stage = by('theater-stage');
  await stage.evaluate((el) => {
    el.scrollTop = 64;
  });
  await expect(by('btn-to-bottom')).toBeVisible();
  await expect(speaker).toBeInViewport({ ratio: 1 });
  const lines = '未寄出的信。\n'.repeat(24);
  await draft.fill(lines);
  await by('btn-toggle-suggestions').click();
  const choice = by('action-suggestion-chip').first();
  const text = await choice.innerText();
  await choice.click();
  await expect(draft).toHaveValue(lines);
  await draft.focus();
  for (const size of [
    { width: 390, height: 200 },
    { width: 844, height: 200 },
    { width: 844, height: 160 },
  ]) {
    await page.setViewportSize(size);
    for (const id of [
      'input-theater-action',
      'btn-send-action',
      'btn-to-bottom',
      'btn-confirm-append-draft',
      'btn-cancel-append-draft',
    ]) {
      await expect(by(id)).toBeInViewport({ ratio: 1 });
    }
    await expect(speaker).toBeInViewport({ ratio: 1 });
    await expect.poll(() => stage.evaluate((el) => el.scrollTop)).toBe(64);
  }
  await by('btn-confirm-append-draft').click();
  await expect(draft).toHaveValue(lines + text);
  await by('btn-to-bottom').click();
  await expect(by('btn-to-bottom')).toHaveCount(0);
  await expect
    .poll(() => stage.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(1);

  // WebKit may move a smaller visual viewport without a layout resize.
  await page.setViewportSize({ width: 844, height: 390 });
  await draft.focus();
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, 'height', { configurable: true, value: 188 });
    Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: 68 });
    viewport.dispatchEvent(new Event('resize'));
  });
  const inside = (id: string) =>
    by(id).evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const view = window.visualViewport!;
      return rect.top >= view.offsetTop && rect.bottom <= view.offsetTop + view.height;
    });
  expect(await inside('btn-send-action')).toBe(true);
  expect(await inside('input-theater-action')).toBe(true);
  await by('btn-open-theater-drawer').click();
  await expect(by('theater-drawer')).toBeVisible();
  expect(await inside('theater-drawer')).toBe(true);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Reflect.deleteProperty(viewport, 'height');
    Reflect.deleteProperty(viewport, 'offsetTop');
    viewport.dispatchEvent(new Event('resize'));
  });
  await by('btn-close-sheet').click();
  await expect(draft).toHaveValue(lines + text);
  await clickMainTab(page, 'tab-bookshelf');
  await expect(page.locator('body[data-stage-size], body[data-stage-overlay]')).toHaveCount(0);
  await expect(by('tab-theater')).toBeInViewport({ ratio: 1 });
});

test('stage2 work sheets cover the story throughout their entrance', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await enterStage(page);
  // Slow compositors can hold the first frame. Also sample a partially progressed transition.
  await page.addStyleTag({ content: '.st-sheet { animation-play-state: paused !important; }' });
  await page.getByTestId('btn-open-theater-drawer').click();
  const sheet = page.getByRole('dialog', { name: '舞台菜单' });
  await expect(sheet).toBeAttached();
  expect(
    await sheet.evaluate((element) => {
      const animation = element.getAnimations()[0];
      return [0, 0.25, 0.5, 1].map((progress) => {
        if (animation?.effect) {
          animation.currentTime = progress * Number(animation.effect.getComputedTiming().duration);
        }
        const style = getComputedStyle(element);
        return style.opacity === '1' && style.backgroundColor.startsWith('rgb(');
      });
    }),
  ).toEqual([true, true, true, true]);
});
