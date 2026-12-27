import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

test.describe('Stage 6A — Shared 3D Sanctuary Engine, Glaze Craft & Flagship Mobile Shell', () => {
  test('verifies single shared WebGLRenderer, demand-driven idle sleep, lite fallback persistence, collapsible header, dock feather veil, YueSealBadge & 3-theme mobile/desktop audit', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const shotDir = `artifacts/stage6a/${browserName}`;
    mkdirSync(shotDir, { recursive: true });

    const assertNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
    };

    // 1. Mobile 390x844 First-Class Perspective
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // Import 2 sample books so bookshelf has rich content and scrollable height
    await page.getByTestId('input-import-book').setInputFiles([
      {
        name: '雾港旧录.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 寒灯听潮\n\n夜雾顺着码头青石蔓延，檐下铜铃轻轻晃动，一页未完的手稿留在案头。',
          'utf8',
        ),
      },
      {
        name: '玉山风物志.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 青松烟岚\n\n晨光穿过山谷松影，青石台阶上尚存昨夜细雨留下的微光。',
          'utf8',
        ),
      },
    ]);
    await expect(page.getByTestId('book-card')).toHaveCount(2);

    // Check YueJing jade primary color + top breathing space (not stuck to top 0px)
    const shelfAudit = await page.evaluate(() => {
      const heading = document.querySelector('[data-testid="bookshelf-collapsible-header"] h1');
      const importBtn = document.querySelector('[data-testid="btn-import-book"]');
      const dock = document.querySelector('.ub-tabbar-floating');
      const dockBefore = dock ? getComputedStyle(dock, '::before') : null;
      return {
        headingTop: heading ? Math.round(heading.getBoundingClientRect().top) : 0,
        importBtnBg: importBtn ? getComputedStyle(importBtn).backgroundColor : '',
        featherHeight: dockBefore ? parseFloat(dockBefore.height) : 0,
      };
    });
    expect(shelfAudit.headingTop).toBeGreaterThanOrEqual(18);
    expect(shelfAudit.importBtnBg).toBe('rgb(31, 107, 87)'); // #1F6B57 cold jade
    expect(shelfAudit.featherHeight).toBeGreaterThanOrEqual(24);

    await assertNoOverflow('mobile-paper-bookshelf');
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-bookshelf.png` });

    // 2. Navigate to Settings Index on Mobile 390x844 — verify compact 3-Realm paper swatch strip (zero 3D orbs), YueSealBadge & CollapsibleHeader
    await page.getByTestId('tab-settings').click();
    await expect(page.getByTestId('settings-collapsible-header')).toBeVisible();
    await expect(page.getByTestId('settings-seal-appearance')).toBeVisible();
    await expect(page.getByTestId('settings-realm-strip')).toBeVisible();
    await expect(page.getByTestId('tri-realm-sanctuary-card')).toHaveCount(0);

    await page.waitForTimeout(220);
    await assertNoOverflow('mobile-paper-settings-index');
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-settings-index.png` });

    // Verify CollapsibleHeader collapses smoothly when scrolling settings index down
    await page.evaluate(() => {
      const main = document.querySelector('main');
      if (main) main.scrollTop = 180;
    });
    await expect(page.getByTestId('settings-collapsible-header')).toHaveAttribute(
      'data-collapsed',
      'true',
    );
    await page.waitForTimeout(240);
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-settings-collapsed.png` });

    // Scroll back to top
    await page.evaluate(() => {
      const main = document.querySelector('main');
      if (main) main.scrollTop = 0;
    });
    await expect(page.getByTestId('settings-collapsible-header')).toHaveAttribute(
      'data-collapsed',
      'false',
    );

    // 3. Switch themes live on compact 3-Realm paper swatch strip
    await page.getByTestId('settings-quick-realm-clear').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
    await page.waitForTimeout(200);

    await page.getByTestId('settings-quick-realm-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(200);

    // Verify Push & Pop native transitions on Appearance sub-page
    await page.getByTestId('settings-appearance').click();
    await expect(page.getByTestId('settings-root')).toHaveAttribute('data-nav-dir', 'push');
    await page.getByTestId('settings-back').click();
    await expect(page.getByTestId('settings-root')).toHaveAttribute('data-nav-dir', 'pop');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-settings-index.png` });

    // Verify single shared WebGLRenderer & 0%-GPU idle sleep on single-book 3D Pull-Out Inspect
    await page.getByTestId('tab-bookshelf').click();
    await page.waitForTimeout(240);
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-bookshelf.png` });

    await page.locator('[data-testid^="shelf-book-"]').first().click();
    const inspectViewport = page.getByTestId('bookshelf-3d-viewport');
    await expect(inspectViewport).toBeVisible();
    await expect(inspectViewport).toHaveAttribute('data-3d-idle', 'true', { timeout: 6000 });
    const renderMode = await inspectViewport.getAttribute('data-3d-mode');
    if (renderMode === 'webgl') {
      const metrics = await page.evaluate(
        () =>
          (
            window as unknown as {
              __ubSanctuary3dMetrics?: {
                rendererCreatedCount: number;
                activeRendererCount: number;
                isIdle: boolean;
                dpr: number;
                totalFramesRendered: number;
              };
            }
          ).__ubSanctuary3dMetrics,
      );
      expect(metrics?.rendererCreatedCount).toBe(1);
      expect(metrics?.activeRendererCount).toBe(1);
      expect(metrics?.isIdle).toBe(true);
      expect(metrics?.dpr).toBeLessThanOrEqual(2);
      expect(metrics?.totalFramesRendered).toBeGreaterThanOrEqual(1);
    }
    await page.getByTestId('btn-inspect-close').click();

    // Capture Clear Bookshelf on Mobile
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/mobile-390-clear-bookshelf.png` });

    // 4. Test 'lite' 3D performance mode toggle & persistence across reload
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-reading-craft').click();
    await page.getByTestId('sanctuary-3d-mode-lite').click();
    await page.getByTestId('tab-bookshelf').click();
    await page.locator('[data-testid^="shelf-book-"]').first().click();
    await expect(page.getByTestId('bookshelf-3d-viewport')).toHaveAttribute(
      'data-3d-mode',
      'fallback-2d',
    );
    await expect(page.getByTestId('bookshelf-25d-fallback')).toBeVisible();

    await page.reload();
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-reading-craft').click();
    await expect(page.getByTestId('sanctuary-3d-mode-lite')).toHaveAttribute('aria-pressed', 'true');

    // Restore full 3D mode & Paper theme for Desktop 1280x800 captures
    await page.getByTestId('sanctuary-3d-mode-full').click();
    await page.getByTestId('settings-back').click();
    await page.getByTestId('settings-quick-realm-paper').click();

    // 5. Desktop 1280x800 Three-Theme Captures (柔雾 + 清朗 + 墨夜)
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => {
      const main = document.querySelector('main');
      if (main) main.scrollTop = 0;
    });
    await page.waitForTimeout(260);
    await assertNoOverflow('desktop-paper-settings-3d');
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-settings-3d.png` });

    await page.getByTestId('rail-inkdrop-clear').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/desktop-1280-clear-settings-3d.png` });

    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/desktop-1280-ink-settings-3d.png` });

    await page.getByTestId('tab-bookshelf').click();
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/desktop-1280-ink-bookshelf.png` });

    await page.getByTestId('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-bookshelf.png` });

    expect(errors).toEqual([]);
  });
});
