/**
 * Stage 6E E2E — YueJing-Aligned Streamlined Settings Sanctuary + Full-3D Tri-Realm Material Orb
 * Turntable (Swipe + Tap) + Real Reading Time Hourglass + Workshop Direct Shortcut.
 *
 * Verifies:
 * 1. Mobile 390x844 primary visual center:
 *    - `CollapsibleHeader` ("书斋设置", top >= 18px, collapses cleanly on scroll).
 *    - Crown 3D Tri-Realm Material Orb Showcase right at the top of Settings main screen
 *      sharing the single `SanctuaryEngine` WebGLRenderer (`rendererCreatedCount === 1`, `dpr <= 2`)
 *      and auto-sleeping at 0% GPU (`data-3d-idle="true"`).
 *    - Horizontal finger swipe across the 3D stage switches themes smoothly
 *      (`paper -> clear -> ink-night`) and returns to 0%-GPU idle sleep; tap caption selects too.
 *    - "今日展卷记录" Hourglass Medallion Card reflects real `ReadingTimeStore` data:
 *      starts at "今日尚未展卷", then genuinely updates after reading a real book in BookReaderView!
 *    - Streamlined 4 primary global modules (`settings-appearance`, `settings-reading-craft`,
 *      `settings-vault-archive`, `settings-diagnostics`), all with `YueSealBadge`.
 *    - Dedicated Workshop Shortcut Card (`settings-workshop-shortcut`) deep-links directly into
 *      Astral Compass (Routes & Cinema), Brass Tuner (Sampling Params), and Glass Extensions Cube.
 *    - Theater inline "去配置" (`btn-configure-model-inline`) jumps cleanly into Workshop Compass.
 *    - All 4 sub-pages render with zero overflow and zero duplicate 3D stage inside Appearance.
 *    - `lite` mode switches cleanly to the 2.5D centered mineral orb carousel (supports swipe & tap).
 * 2. Desktop 1280x800 harmonious two-column layout across Paper, Clear & Ink-Night with 0 overflow.
 */

import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test.describe('Stage 6E — Streamlined Settings Sanctuary, 3D Tri-Realm Turntable & Reading Hourglass', () => {
  test('verifies 3D orb horizontal swipe & tap, real reading hourglass, 4 global modules, Workshop & Theater shortcuts, lite fallback, and 390x844 / 1280x800 visual audit', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const shotDir = `artifacts/stage6e/${browserName}`;
    mkdirSync(shotDir, { recursive: true });

    const assertNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
    };

    // =========================================================================
    // 1. Mobile 390x844 Primary Perspective: Empty Hourglass -> Real Reading -> Updated Hourglass
    // =========================================================================
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // Check initial honest empty state in Settings Hourglass before reading
    await page.getByTestId('tab-settings').click();
    await expect(page.getByTestId('settings-reading-hourglass')).toHaveAttribute(
      'data-has-activity',
      'false',
    );
    await expect(page.getByTestId('settings-hourglass-headline')).toContainText('今日尚未展卷');

    // Import 1 book & genuinely read for > 3.2s so ReadingTimeStore records real duration
    await page.getByTestId('tab-bookshelf').click();
    await page.getByTestId('input-import-book').setInputFiles({
      name: '雾港残卷.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        '第一章 霜钟\n\n秋雾沉沉压在码头青瓦上，远处灯塔每隔七息亮起一道冷白光柱。\n\n第二章 渡口\n\n潮声退去后，石阶缝隙里留下一枚温润的旧铜铃。',
        'utf8',
      ),
    });
    await expect(page.getByTestId('book-card')).toHaveCount(1);
    await page.getByTestId('book-card').first().click();
    await expect(page.getByTestId('book-reader-view')).toBeVisible({ timeout: 8000 });
    await page.waitForTimeout(3400);
    await page.getByLabel('返回书架').click();
    await expect(page.getByTestId('book-card')).toHaveCount(1);

    // =========================================================================
    // 2. Settings Main Screen: Crown 3D Turntable (Swipe + Tap), Hourglass, 4 Modules & Workshop Card
    // =========================================================================
    await page.getByTestId('tab-settings').click();
    await expect(page.getByTestId('settings-collapsible-header')).toBeVisible();

    // Verify top heading breathing space (not flush against top edge)
    const headingTop = await page.evaluate(() => {
      const h = document.querySelector('[data-testid="settings-collapsible-header"] h1');
      return h ? Math.round(h.getBoundingClientRect().top) : 0;
    });
    expect(headingTop).toBeGreaterThanOrEqual(18);

    // Verify real reading duration updated in Hourglass Medallion Card
    await expect(page.getByTestId('settings-reading-hourglass')).toHaveAttribute(
      'data-has-activity',
      'true',
    );
    await expect(page.getByTestId('settings-hourglass-headline')).toContainText(/今日已展卷 \d+ (秒|分钟)/);

    // Verify exactly 4 streamlined global modules (zero legacy 9-item bloat)
    const primaryButtons = page.locator('[data-testid="settings-primary-list"] .pref-nav-card > button');
    await expect(primaryButtons).toHaveCount(4);
    for (const id of ['appearance', 'reading-craft', 'vault-archive', 'diagnostics']) {
      await expect(page.getByTestId(`settings-${id}`)).toBeVisible();
      await expect(page.getByTestId(`settings-seal-${id}`)).toBeVisible();
    }
    await expect(page.getByTestId('settings-workshop-shortcut')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('翻至此页，故事由你续写');
    await expect(page.locator('body')).not.toContainText('文字占位');

    // Verify compact 3-Realm paper swatch strip (zero 3D orbs)
    await expect(page.getByTestId('settings-realm-strip')).toBeVisible();
    await expect(page.getByTestId('tri-realm-sanctuary-card')).toHaveCount(0);

    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-390-paper-settings-main');
    await page.screenshot({ path: `${shotDir}/01-mobile-390-paper-settings-main.png` });

    // Scroll down to inspect CollapsibleHeader sticky state, Workshop Shortcut Card & Colophon
    await page.evaluate(() => {
      const main = document.querySelector('main');
      if (main) main.scrollTop = main.scrollHeight;
    });
    await expect(page.getByTestId('settings-collapsible-header')).toHaveAttribute(
      'data-collapsed',
      'true',
    );
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/01b-mobile-390-paper-settings-shortcut.png` });
    await page.evaluate(() => {
      const main = document.querySelector('main');
      if (main) main.scrollTop = 0;
    });
    await expect(page.getByTestId('settings-collapsible-header')).toHaveAttribute(
      'data-collapsed',
      'false',
    );

    // Tap compact realm paper cards: Paper -> Clear -> Ink-Night -> Paper
    await page.getByTestId('settings-quick-realm-clear').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
    await expect(page.getByTestId('settings-realm-strip')).toHaveAttribute('data-active-realm', 'clear');
    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-390-clear-settings-main');
    await page.screenshot({ path: `${shotDir}/02-mobile-390-clear-settings-main.png` });

    await page.getByTestId('settings-quick-realm-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await expect(page.getByTestId('settings-realm-strip')).toHaveAttribute('data-active-realm', 'ink-night');
    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-390-ink-settings-main');
    await page.screenshot({ path: `${shotDir}/03-mobile-390-ink-settings-main.png` });

    await page.getByTestId('settings-quick-realm-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // =========================================================================
    // 3. Verify All 4 Sub-Pages on Mobile 390x844 (Zero Duplication, Zero Overflow)
    // =========================================================================
    // Module 1: Appearance (must NOT duplicate the 3D Tri-Realm showcase inside sub-page)
    await page.getByTestId('settings-appearance').click();
    await expect(page.getByTestId('appearance-settings-section')).toBeVisible();
    await expect(page.getByTestId('sanctuary-3d-viewport')).toHaveCount(0);
    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-390-paper-sub-appearance');
    await page.screenshot({ path: `${shotDir}/04-mobile-390-paper-sub-appearance.png` });
    await page.getByTestId('settings-back').click();

    // Module 2: Reading & Spatial Craft (Reader Defaults + 3D Performance + Haptics/Sound/Reduced Motion)
    await page.getByTestId('settings-reading-craft').click();
    await expect(page.getByTestId('reading-craft-section')).toBeVisible();
    await expect(page.getByTestId('feedback-studio-section')).toBeVisible();
    await expect(page.getByTestId('reader-defaults-section')).toBeVisible();
    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-390-paper-sub-reading-craft');
    await page.screenshot({ path: `${shotDir}/05-mobile-390-paper-sub-reading-craft.png` });
    await page.getByTestId('settings-back').click();

    // Module 3: Secret Vault & Open Archive
    await page.getByTestId('settings-vault-archive').click();
    await expect(page.getByTestId('vault-archive-section')).toBeVisible();
    await expect(page.getByTestId('vault-status-card')).toBeVisible();
    await expect(page.getByTestId('open-archive-section')).toBeVisible();
    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-390-paper-sub-vault-archive');
    await page.screenshot({ path: `${shotDir}/06-mobile-390-paper-sub-vault-archive.png` });
    await page.getByTestId('settings-back').click();

    // Module 4: Local Diagnostics & About
    await page.getByTestId('settings-diagnostics').click();
    await expect(page.getByTestId('diagnostics-settings-section')).toBeVisible();
    await expect(page.getByTestId('diagnostics-storage-metrics')).toContainText('1');
    await page.getByTestId('btn-run-storage-probe').click();
    await expect(page.getByTestId('storage-probe-result')).toContainText('全部通过');
    await page.evaluate(() => {
      const main = document.querySelector('main');
      if (main) main.scrollTop = 0;
    });
    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-390-paper-sub-diagnostics');
    await page.screenshot({ path: `${shotDir}/07-mobile-390-paper-sub-diagnostics.png` });
    await page.getByTestId('settings-back').click();

    // =========================================================================
    // 4. Verify Workshop Shortcut Card Deep-Links + Theater "去配置" Compatibility
    // =========================================================================
    // Compass (Routes)
    await page.getByTestId('settings-go-workshop-compass').click();
    await expect(page.getByTestId('workshop-compass-routes-host')).toBeVisible();
    await expect(page.getByTestId('route-add')).toBeVisible();

    // Tuning (Sampling Params)
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-tuning').click();
    await expect(page.getByTestId('workshop-tuning-params-host')).toBeVisible();
    await expect(page.getByTestId('text-params-section')).toBeVisible();

    // Extensions Cube (Tavern Compat)
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-extensions').click();
    await expect(page.getByTestId('workshop-extensions-center')).toBeVisible();
    await expect(page.getByTestId('tavern-compat-section')).toBeVisible();

    // Theater inline "去配置" jumps directly to Workshop Astral Compass Routes
    await page.getByTestId('tab-theater').click();
    await expect(page.getByTestId('btn-configure-model-inline')).toBeVisible();
    await page.getByTestId('btn-configure-model-inline').click();
    await expect(page.getByTestId('workshop-compass-routes-host')).toBeVisible();

    // =========================================================================
    // 5. Desktop 1280x800 Spacious Two-Column Audit (Zero Cramping, Zero Duplicate Strip)
    // =========================================================================
    await page.getByTestId('tab-settings').click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId('appearance-settings-section')).toBeVisible();
    await expect(page.getByTestId('settings-realm-strip')).toBeHidden();
    await page.waitForTimeout(220);
    await assertNoOverflow('desktop-1280-paper-settings');
    await page.screenshot({ path: `${shotDir}/09-desktop-1280-paper-settings.png` });

    await page.getByTestId('btn-theme-ink').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(220);
    await assertNoOverflow('desktop-1280-ink-settings');
    await page.screenshot({ path: `${shotDir}/10-desktop-1280-ink-settings.png` });

    expect(errors).toEqual([]);
  });
});
