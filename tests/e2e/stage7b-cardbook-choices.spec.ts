import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR = path.resolve('artifacts/stage7b/screenshots');

async function capture(page: Page, filename: string) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  await page.screenshot({ path: path.join(SHOT_DIR, filename), animations: 'disabled' });
}

async function setTheme(page: Page, preset: 'paper' | 'ink-night') {
  await clickMainTab(page, 'tab-settings');
  const label = preset === 'ink-night' ? /墨夜/ : /柔雾/;
  const btn = page.getByRole('button', { name: label }).first();
  await btn.waitFor({ state: 'visible', timeout: 8000 });
  await btn.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', preset);
}

test('Stage 7B: multi-greeting preview & switcher, <options> bubbles, templates, personas, protagonist 3D card book & cast bonds', async ({
  page,
  browserName,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  let outboundModelRequests = 0;
  await page.route('**/__dev_proxy*', async (route) => {
    outboundModelRequests += 1;
    await route.abort();
  });

  // Start on mobile 390x844 (first-class viewport)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // 1. Import a multi-greeting Tavern character card (with <options> block in greeting #3)
  await clickMainTab(page, 'tab-tavern');
  const multiGreetingCard = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: '林素衣',
      description: '旧港档案室调查员，随身携带半截红蜡烛与铜质怀表。',
      personality: '冷静克制，重诺守信。',
      scenario: '雾夜三楼走廊',
      first_mes: '雨势渐密，林素衣替{{user}}推开档案室木门，低声道：“先别开主灯。”',
      alternate_greetings: [
        '走廊尽头的感应灯暗了下去。林素衣把怀表按在掌心，回头看了{{user}}一眼：“三秒后听见敲门声，千万别回头。”',
        '雾气漫过门槛，桌上只剩半截尚温的红蜡烛与一份未拆封的旧卷宗。\n\n<options>\n请选择下一步行动：\n1. 请 <char> 先点亮红蜡烛照向门缝\n2. 由 <user> 拆开桌上的旧卷宗核对日期\n3. 保持静默，侧耳听走廊里的脚步方向\n</options>',
      ],
    },
  };

  await page.getByTestId('input-import-card').setInputFiles({
    name: 'lin-suyi-card.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(multiGreetingCard), 'utf-8'),
  });
  await expect(page.getByText('林素衣').first()).toBeVisible();

  // 2. Open Theater Lobby -> Card Picker -> Preview alternate greetings before launching
  await clickMainTab(page, 'tab-theater', false);
  const cardBtn = page.getByTestId('btn-lobby-start-card');
  if (await cardBtn.isVisible().catch(() => false)) {
    await cardBtn.click();
  } else {
    const portalCard = page.getByTestId('portal-action-card');
    if (await portalCard.isVisible().catch(() => false)) {
      await portalCard.click();
    } else {
      await page.getByTestId('btn-theater-back-lobby').click();
      await page.getByTestId('btn-lobby-start-card').click();
    }
  }

  await expect(page.getByTestId('theater-card-picker')).toBeVisible();
  await page.getByTestId('picker-card-item').first().click();
  await expect(page.getByTestId('greeting-preview-card')).toBeVisible();
  await expect(page.getByTestId('greeting-preview-text')).toContainText('先别开主灯');

  // Flip to alternate greeting 2 in preview
  await page.getByTestId('btn-greeting-preview-next').click();
  await expect(page.getByTestId('greeting-preview-text')).toContainText('千万别回头');

  // Launch session with greeting #2
  await page.getByTestId('btn-start-card-with-greeting').click();
  await expect(page.getByTestId('theater-stage')).toBeVisible();
  await expect(page.getByTestId('stage-greeting-switcher')).toBeVisible();
  await expect(page.getByTestId('stage-greeting-counter')).toContainText('2 / 3');

  // 3. Switch in-stage to greeting #3 and verify <options> interactive choice bubbles extraction
  await page.getByTestId('btn-stage-greeting-next').click();
  await expect(page.getByTestId('stage-greeting-counter')).toContainText('3 / 3');
  await expect(page.getByTestId('turn-choice-bubbles')).toBeVisible();
  await expect(page.getByTestId('turn-choice-bubble')).toHaveCount(3);
  // Raw <options> tag must NOT leak into visible prose
  await expect(page.getByTestId('theater-turn').first()).not.toContainText('<options>');

  if (browserName === 'chromium') {
    await capture(page, '01-mobile-paper-stage-greetings-options.png');
  }

  // 4. Test local-only choice bubble selection & non-overwriting append banner
  const composer = page.getByTestId('input-theater-action');
  await page.getByTestId('turn-choice-bubble').nth(0).click();
  await expect(composer).toHaveValue('请 林素衣 先点亮红蜡烛照向门缝');

  // Clicking a second bubble offers append instead of silently overwriting
  await page.getByTestId('turn-choice-bubble').nth(2).click();
  await expect(page.getByTestId('draft-append-banner')).toBeVisible();
  await page.getByTestId('btn-confirm-append-draft').click();
  await expect(composer).toHaveValue(
    '请 林素衣 先点亮红蜡烛照向门缝\n保持静默，侧耳听走廊里的脚步方向',
  );
  expect(outboundModelRequests).toBe(0);

  // 5. Quick Action Templates Sheet: open from expanded suggestions bar, save favorite + replace draft locally
  await page.getByTestId('btn-toggle-suggestions').click();
  await page.getByTestId('btn-open-action-templates').click();
  await expect(page.getByTestId('action-templates-sheet')).toBeVisible();
  await page.getByTestId('btn-save-draft-as-template').click();
  await page.getByTestId('input-template-title').fill('雾夜试探套路');
  await page.getByTestId('btn-confirm-save-template').click();
  await expect(page.getByTestId('template-favorite-item')).toHaveCount(1);

  if (browserName === 'chromium') {
    await capture(page, '02-mobile-paper-action-templates.png');
  }

  await page.getByTestId('btn-tpl-mode-replace').click();
  await page.getByTestId('btn-apply-template-tpl-observe').click();
  await expect(composer).toHaveValue('（停顿片刻，不动声色地观察对方的神情与细微动作）');
  expect(outboundModelRequests).toBe(0);

  // 6. Player Identity (Persona) Quick Picker via Stage Drawer
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-persona').click();
  await expect(page.getByTestId('persona-picker-sheet')).toBeVisible();

  await page.getByTestId('btn-persona-new').click();
  await page.getByTestId('input-persona-name').fill('沈砚');
  await page.getByTestId('input-persona-title').fill('档案室值夜人');
  await page.getByTestId('input-persona-appearance').fill('黑框眼镜、深灰长风衣');
  await page.getByTestId('input-persona-desc').fill('习惯用铅笔在旧账本背面标注时间。');
  await page.getByTestId('btn-save-persona').click();

  await expect(page.getByTestId('persona-list-item')).toHaveCount(1);
  await page.getByTestId('btn-apply-persona').first().click();
  await expect(page.getByTestId('persona-current-name')).toHaveText('沈砚');

  if (browserName === 'chromium') {
    await capture(page, '03-mobile-paper-persona-picker.png');
  }
  await page.getByTestId('btn-close-sheet').click();

  // Verify {{user}} in extracted choice bubbles personalized to 沈砚
  await expect(page.getByTestId('turn-choice-bubble').nth(1)).toContainText('沈砚');

  // 7. Add a supporting cast member so we can test Protagonist 3D Card Book + Dynamic Cast Bonds + 3D Deck
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-cast').click();
  await page.getByTestId('btn-new-cast').click();
  await page.getByTestId('input-cast-name').fill('林素衣');
  await page.getByTestId('btn-add-cast').click();
  await expect(page.getByTestId('cast-dossier-item')).toHaveCount(1);
  await page.getByTestId('btn-close-sheet').click();

  // Open Protagonist 3D Card Book from Floating Bookmark Orb
  await page.getByTestId('theater-floating-orb').click();
  await page.getByTestId('orb-action-cardbook').click();
  await expect(page.getByTestId('protagonist-card-book')).toBeVisible();

  if (browserName === 'chromium') {
    await capture(page, '04-mobile-paper-cardbook-front.png');
  }

  // Flip Protagonist 3D Card to back & verify 6-axis SVG radar
  await page.getByTestId('btn-flip-protagonist-card').click();
  await expect(page.getByTestId('protagonist-3d-card')).toHaveAttribute('data-flipped', 'true');
  await expect(page.getByTestId('wizard-attribute-radar')).toBeVisible();

  if (browserName === 'chromium') {
    await capture(page, '05-mobile-paper-cardbook-back.png');
  }

  // In-session micro-adjustment + save profile + save reusable template
  await page.getByTestId('btn-cardbook-edit').click();
  await page.getByTestId('input-cardbook-identity').fill('档案室值夜人');
  await page.getByTestId('btn-cardbook-attr-inc-wit').click();
  await expect(page.getByTestId('val-cardbook-attr-wit')).toHaveText('6');
  await page.getByTestId('btn-cardbook-save-profile').click();
  await expect(page.getByTestId('cardbook-feedback')).toContainText('主角档案已写入本局');

  await page.getByTestId('btn-cardbook-more-actions').click();
  await page.getByTestId('btn-cardbook-templates').click();
  await page.getByTestId('input-cardbook-template-label').fill('沈砚·夜班档案模板');
  await page.getByTestId('btn-cardbook-save-template').click();
  await expect(page.getByTestId('cardbook-template-item')).toHaveCount(1);

  // Supporting cast dynamic bond update
  await page.getByTestId('btn-cardbook-edit-bond').first().click();
  await page.getByTestId('btn-cardbook-open-bond-form').click();
  await page.getByTestId('btn-bond-tier-trusted').click();
  await page.getByTestId('input-bond-impression').fill('冷静可靠，值得托付旧钥匙');
  await page.getByTestId('input-bond-reason').fill('在三楼浓雾中配合探明敲门规律');
  await page.getByTestId('btn-save-bond-shift').click();

  await expect(page.getByTestId('cardbook-favor-badge').first()).toHaveText('信任');
  await expect(page.getByTestId('cardbook-latest-shift').first()).toContainText('冷静可靠');

  // 8. Jump to upgraded 3D Hand Deck: Slot 0 = Protagonist Card, Slot 1 = Supporting Cast Bond Card
  if (!(await page.getByTestId('btn-cardbook-open-deck').isVisible().catch(() => false))) {
    await page.getByTestId('btn-cardbook-more-actions').click();
  }
  await page.getByTestId('btn-cardbook-open-deck').click();
  await expect(page.getByTestId('character-deck-overlay')).toBeVisible();
  await expect(
    page.locator('[data-testid="deck-fan-card"][data-offset="0"]'),
  ).toHaveAttribute('data-card-kind', 'protagonist');

  // Flip protagonist card in 3D deck
  await page.getByTestId('btn-deck-flip').click();
  await expect(page.getByTestId('deck-focused-detail')).toHaveAttribute('data-flipped', 'true');
  if (browserName === 'chromium') {
    await capture(page, '06-mobile-deck-protagonist-back.png');
  }

  // Step to supporting cast card & verify favorability pill + inline tier adjust on 3D back
  await page.getByTestId('btn-deck-next').click();
  await expect(
    page.locator('[data-testid="deck-fan-card"][data-offset="0"]'),
  ).toHaveAttribute('data-card-kind', 'cast');
  await expect(page.getByTestId('deck-favor-pill')).toHaveText('信任');
  await page.getByTestId('btn-deck-flip').click();
  await page.getByTestId('btn-deck-toggle-quick-edit').click();
  await page.getByTestId('btn-deck-bond-intimate').click();
  await expect(page.getByTestId('btn-deck-bond-intimate')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('btn-close-deck').click();

  // 9. Capture Ink-Night (mobile 390x844) + Desktop 1280x800 (Paper & Ink-Night) visual audit shots
  if (browserName === 'chromium') {
    await setTheme(page, 'ink-night');
    await clickMainTab(page, 'tab-theater', true);
    await expect(page.getByTestId('turn-choice-bubbles')).toBeVisible();
    await capture(page, '07-mobile-dark-stage-options.png');

    await page.getByTestId('theater-floating-orb').click();
    await page.getByTestId('orb-action-cardbook').click();
    await expect(page.getByTestId('protagonist-card-book')).toBeVisible();
    await capture(page, '08-mobile-dark-cardbook.png');
    await page.getByTestId('btn-close-sheet').click();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('turn-choice-bubbles')).toBeVisible();
    await capture(page, '09-desktop-dark-stage-options.png');

    await page.getByTestId('theater-floating-orb').click();
    await page.getByTestId('orb-action-cardbook').click();
    await page.getByTestId('btn-flip-protagonist-card').click();
    await expect(page.getByTestId('wizard-attribute-radar')).toBeVisible();
    await capture(page, '10-desktop-dark-cardbook-back.png');
    await page.getByTestId('btn-close-sheet').click();

    await setTheme(page, 'paper');
    await clickMainTab(page, 'tab-theater', true);
    await capture(page, '11-desktop-paper-stage-options.png');
  }

  expect(outboundModelRequests).toBe(0);
  expect(errors).toEqual([]);
});
