import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test.describe('Stage 5A — Visual Foundation, Primitives, Sliding Navigation & Tactile Foley', () => {
  test('removes celestial clutter, loads offline serif, renders sliding dock/rail/segmented pills, persists feedback toggles, and supports swipe-dismiss', async ({
    page,
    browserName,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const shotDir = `artifacts/stage5a/${browserName}`;
    mkdirSync(shotDir, { recursive: true });

    // 1. Desktop 1280x800 — verify zero celestial backdrop, offline serif font, 3 ink drops & bookmark rail
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await expect(page.locator('.ub-celestial-backdrop')).toHaveCount(0);
    await expect(page.locator('.ub-rail-inkdrops')).toBeVisible();
    await expect(page.locator('.ub-rail-bookmark-bar')).toBeVisible();

    const fontCheck = await page.evaluate(async () => {
      await document.fonts.ready;
      const serifVar = getComputedStyle(document.documentElement)
        .getPropertyValue('--ub-font-serif')
        .trim();
      const loadedFaces = Array.from(document.fonts)
        .filter((f) => f.status === 'loaded')
        .map((f) => f.family);
      return { serifVar, loadedFaces };
    });
    expect(fontCheck.serifVar).toContain('Noto Serif SC Variable');

    // Import 2 sample books so bookshelf visual audit shows real content
    await page.getByTestId('input-import-book').setInputFiles([
      {
        name: '山海旧录.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 寒鸦渡\n\n秋风掠过石桥，檐下纸灯轻轻摇晃，提灯人驻足片刻。',
          'utf8',
        ),
      },
      {
        name: '青灯笔谈.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 夜雨听檐\n\n雨滴落在青瓦之上，屋内案头摊开一卷尚未落款的手抄本。',
          'utf8',
        ),
      },
    ]);
    await expect(page.getByTestId('book-card')).toHaveCount(2);
    await expect(page.locator('body')).not.toContainText('文字占位');

    // Capture Desktop Paper (柔雾) views
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-bookshelf.png` });

    await page.getByTestId('tab-tavern').click();
    await page.getByTestId('workshop-view-list').click();
    await expect(page.locator('.wk-shelves[data-sliding-ready="true"]')).toBeVisible();
    await page.getByTestId('workshop-preset').click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-tavern.png` });

    await page.getByTestId('tab-settings').click();
    await expect(page.locator('body')).not.toContainText('翻至此页，故事由你续写');
    await page.getByTestId('settings-reading-craft').click();
    await expect(page.getByTestId('feedback-settings-section')).toBeVisible();
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-settings.png` });

    // Exercise procedural foley preview & feedback switches
    await page.getByTestId('btn-preview-foley').click();
    await page.getByTestId('switch-haptics').click();
    await expect(page.getByTestId('switch-haptics')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('switch-sound').click();
    await expect(page.getByTestId('switch-sound')).toHaveAttribute('aria-checked', 'false');
    await page.getByTestId('switch-reduced-motion').click();
    await expect(page.getByTestId('switch-reduced-motion')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');

    // Reload and verify feedback preferences persist
    await page.reload();
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-reading-craft').click();
    await expect(page.getByTestId('switch-haptics')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('switch-sound')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('switch-reduced-motion')).toHaveAttribute('aria-checked', 'true');
    // Restore default feedback prefs for visual screenshots with motion enabled
    await page.getByTestId('switch-haptics').click();
    await page.getByTestId('switch-sound').click();
    await page.getByTestId('switch-reduced-motion').click();

    // Switch Desktop ink-drop to Ink-Night (墨夜) and capture
    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/desktop-1280-ink-settings.png` });

    await page.getByTestId('tab-bookshelf').click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/desktop-1280-ink-bookshelf.png` });

    // Switch to Clear (清朗) to verify all 3 ink drops work
    await page.getByTestId('rail-inkdrop-clear').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
    await page.getByTestId('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // 2. Mobile 390x844 — verify sliding dock pill, swipe-to-dismiss sheet & both themes
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('mobile-dock-pill')).toBeVisible();
    await page.waitForTimeout(260);
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-bookshelf.png` });

    const pillXBookshelf = await page
      .getByTestId('mobile-dock-pill')
      .evaluate((el) => el.getBoundingClientRect().x);

    await page.getByTestId('tab-settings').click();
    await page.waitForTimeout(280);
    const pillXSettings = await page
      .getByTestId('mobile-dock-pill')
      .evaluate((el) => el.getBoundingClientRect().x);
    expect(pillXSettings).toBeGreaterThan(pillXBookshelf + 150);

    // Mobile Settings index must NOT show old slogan banner
    await expect(page.locator('.pref-paper')).toHaveCount(0);
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-settings-index.png` });

    await page.getByTestId('settings-appearance').click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-settings-appearance.png` });

    // Test swipe-down-to-dismiss on a native bottom sheet (Model Route editor via Workshop Shortcut)
    await page.getByTestId('settings-back').click();
    await page.getByTestId('settings-go-workshop-compass').click();
    await page.getByTestId('route-add').click();
    await expect(page.getByTestId('settings-sheet')).toBeVisible();
    const dragZone = page.locator('[data-testid="settings-sheet"] .ub-sheet-drag-zone');
    const box = await dragZone.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      const startX = box.x + box.width * 0.4;
      const startY = box.y + box.height * 0.5;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX, startY + 140, { steps: 6 });
      await page.mouse.up();
    }
    await expect(page.getByTestId('settings-sheet')).toHaveCount(0);

    // Switch to Ink-Night on Mobile and capture Bookshelf & Settings
    await page.getByTestId('tab-settings').click();
    if (await page.getByTestId('settings-back').isVisible()) {
      await page.getByTestId('settings-back').click();
    }
    await page.getByTestId('settings-appearance').click();
    await page.getByTestId('btn-theme-ink').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-settings-appearance.png` });

    await page.getByTestId('settings-back').click();
    await page.waitForTimeout(180);
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-settings-index.png` });

    await page.getByTestId('tab-bookshelf').click();
    await page.waitForTimeout(260);
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-bookshelf.png` });

    // Zero horizontal overflow on mobile
    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(noOverflow).toBe(true);
    expect(errors).toEqual([]);
  });
});
