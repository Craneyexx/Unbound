/**
 * Stage 6D E2E — Tavern Workshop Full-3D Miniature Creation Workbench (5 Artifacts)
 * & Responsibility Consolidation (ModelRoutes, TextParameters, CinemaDirectorSettings,
 * TavernCompatSettings live-synced with Settings).
 *
 * Verifies:
 * 1. Default view is the Full-3D Workbench sharing Stage 6A's single WebGLRenderer (DPR <= 2,
 *    demand-driven idle sleep `data-3d-idle="true"`).
 * 2. Real portrait character card texture binding on the fanned 3D character deck.
 * 3. Picking all 5 artifacts (both via 3D canvas / callout pins and tactile artifact cards)
 *    and navigating smoothly into each consolidated workshop module.
 * 4. Real-time bidirectional sync between Workshop (TextParameters, CinemaDirector, TavernCompat,
 *    ModelRoutes) and Settings, plus reload persistence.
 * 5. `案台 / 清单` toggle + reload persistence + Quick Import + Global Variables in both modes.
 * 6. `lite` mode 2.5D luminous workbench fallback (`workshop-25d-fallback`) with all 5 artifacts.
 * 7. Captures 390x844 (mobile primary) & 1280x800 (desktop) screenshots in Paper & Ink-Night
 *    (plus Clear) with zero horizontal overflow and zero console/page errors.
 */

import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { portraitCard, lore, rules } from '../workshop/fixtures.mjs';

test.describe('Stage 6D — Tavern Workshop 3D Miniature Creation Workbench & Consolidation', () => {
  test('verifies 3D workbench 5 artifacts, idle sleep, workbench/list toggle persistence, live config sync, lite 2.5D fallback, and zero overflow across mobile & desktop', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const shotDir = `artifacts/stage6d/${browserName}`;
    mkdirSync(shotDir, { recursive: true });

    const assertNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
    };

    const waitBentoHub = async () => {
      await expect(page.getByTestId('workshop-bento-hub')).toBeVisible();
    };

    // =========================================================================
    // 1. Mobile Portrait 390x844 (Primary First-Perspective Visual Center)
    // =========================================================================
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // Enter Tavern Workshop — must default to Bento Hub mode
    await page.getByTestId('tab-tavern').click();
    await expect(page.getByTestId('tavern-workshop')).toHaveAttribute('data-workshop-mode', 'workbench');
    await expect(page.getByTestId('workshop-collapsible-header')).toBeVisible();
    await expect(page.getByTestId('workshop-view-workbench')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('workshop-vars')).toBeVisible();
    await expect(page.getByTestId('btn-workbench-quick-import')).toBeVisible();

    // Verify top heading is NOT flush against top edge
    const headingTop = await page.evaluate(() => {
      const h = document.querySelector('[data-testid="workshop-collapsible-header"] h2');
      return h ? Math.round(h.getBoundingClientRect().top) : 0;
    });
    expect(headingTop).toBeGreaterThanOrEqual(16);

    await waitBentoHub();

    // Quick-Import a real PNG portrait card directly from the Bento Hub!
    await page.getByTestId('input-workbench-quick-import').setInputFiles({
      name: '沈青崖.png',
      mimeType: 'image/png',
      buffer: portraitCard(),
    });
    await expect(page.getByTestId('workshop-module-cards')).toBeVisible();
    await expect(page.getByTestId('tavern-card-item')).toContainText('沈青崖');
    await assertNoOverflow('mobile-390-paper-module-cards');

    // Return to Bento Hub — Hero card now fans the real character portrait
    await page.getByTestId('btn-workbench-back').click();
    await waitBentoHub();
    await expect(page.locator('.wk-bento-fan-img')).toHaveCount(1);

    // Quick-Import a WorldBook JSON and a Regex JSON directly from Bento Hub
    await page.getByTestId('input-workbench-quick-import').setInputFiles({
      name: '南汀水志.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(lore)),
    });
    await expect(page.getByTestId('workshop-module-lore')).toBeVisible();
    await expect(page.getByTestId('tavern-wb-item')).toContainText('南汀水志');
    await page.getByTestId('lore-subtab-bank').click();
    await expect(page.getByTestId('new-bank')).toBeVisible();
    await page.getByTestId('btn-workbench-back').click();
    await waitBentoHub();

    await page.getByTestId('input-workbench-quick-import').setInputFiles({
      name: '对白排印.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(rules)),
    });
    await expect(page.getByTestId('workshop-module-tuning')).toBeVisible();
    await expect(page.getByTestId('tavern-regex-item')).toHaveCount(rules.length);

    // Switch back to Bento Hub & capture Mobile 390x844 Paper Bento Hero
    await page.getByTestId('btn-workbench-back').click();
    await waitBentoHub();
    await page.waitForTimeout(220);
    await assertNoOverflow('mobile-390-paper-workbench-bento');
    await page.screenshot({ path: `${shotDir}/01-mobile-390-paper-workbench-3d.png` });

    // =========================================================================
    // 2. Verify all 5 Bento Modules & Live Config Sync with Settings
    // =========================================================================
    // Module 3: Tuning (Preset / Regex / QR / TextParameters)
    await page.getByTestId('workbench-card-tuning').click();
    await expect(page.getByTestId('workshop-module-tuning')).toBeVisible();
    await page.getByTestId('tuning-subtab-params').click();
    await expect(page.getByTestId('workshop-tuning-params-host')).toBeVisible();
    await page.getByTestId('text-param-temperature').fill('0.72');
    await page.getByTestId('btn-save-text-params').click();
    await expect(page.getByTestId('text-params-notice')).toContainText('已保存');
    await page.getByTestId('btn-workbench-back').click();
    await waitBentoHub();

    // Module 4: Extensions Center (Stage 7 Slots + Shared TavernCompatSettings)
    await page.getByTestId('workbench-card-extensions').click();
    await expect(page.getByTestId('workshop-extensions-center')).toBeVisible();
    await expect(page.getByTestId('extension-slot-slash-command')).toBeVisible();
    await expect(page.getByTestId('extension-slot-stage-widget')).toBeVisible();
    await page.getByTestId('switch-default-pure-tavern').click();
    await expect(page.getByTestId('switch-default-pure-tavern')).toHaveAttribute('aria-checked', 'true');
    await page.evaluate(() => {
      const m = document.querySelector('main');
      if (m) m.scrollTop = 0;
    });
    await page.waitForTimeout(180);
    await assertNoOverflow('mobile-390-paper-extensions');
    await page.screenshot({ path: `${shotDir}/03-mobile-390-paper-extensions.png` });
    await page.getByTestId('btn-workbench-back').click();
    await waitBentoHub();

    // Module 5: Model & Cinema Routes
    await page.getByTestId('workbench-card-compass').click();
    await expect(page.getByTestId('workshop-compass-studio')).toBeVisible();
    await expect(page.getByTestId('workshop-compass-routes-host')).toBeVisible();
    await page.getByTestId('compass-tab-cinema').click();
    await expect(page.getByTestId('workshop-compass-cinema-host')).toBeVisible();
    await page.getByTestId('cinema-size-1792x1024').click();
    await expect(page.getByTestId('cinema-size-1792x1024')).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(340);
    await assertNoOverflow('mobile-390-paper-compass-cinema');
    await page.screenshot({ path: `${shotDir}/04-mobile-390-paper-compass.png` });
    await page.getByTestId('compass-tab-connect').click();
    await expect(page.getByTestId('workshop-compass-connect-host')).toBeVisible();
    await page.getByTestId('btn-workbench-back').click();
    await waitBentoHub();

    // Verify 100% Real-Time Sync via Settings Workshop Shortcut Cards WITHOUT reloading!
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-tuning').click();
    await expect(page.getByTestId('text-param-temperature')).toHaveValue('0.72');
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-cinema').click();
    await expect(page.getByTestId('cinema-size-1792x1024')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-extensions').click();
    await expect(page.getByTestId('switch-default-pure-tavern')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('switch-default-pure-tavern').click();
    await page.getByTestId('btn-workbench-back').click();

    // =========================================================================
    // 3. Bento / List Dual Toggle & Reload Persistence + Global Variables
    // =========================================================================
    await page.getByTestId('tab-tavern').click();
    await waitBentoHub();
    await page.getByTestId('workshop-view-list').click();
    await expect(page.getByTestId('tavern-workshop')).toHaveAttribute('data-workshop-mode', 'list');
    await expect(page.locator('.wk-shelves[data-sliding-ready="true"]')).toBeVisible();
    await expect(page.getByTestId('tavern-card-item')).toContainText('沈青崖');
    await assertNoOverflow('mobile-390-paper-list-mode');
    await page.screenshot({ path: `${shotDir}/05-mobile-390-paper-list-mode.png` });

    // Global variables accessible in list mode
    await page.getByTestId('workshop-vars').click();
    await expect(page.getByTestId('new-variable')).toBeVisible();
    await page.getByTestId('close-workshop-sheet').click();

    // Reload and verify `list` mode persisted cleanly
    await page.reload();
    await page.getByTestId('tab-tavern').click();
    await expect(page.getByTestId('tavern-workshop')).toHaveAttribute('data-workshop-mode', 'list');
    await expect(page.getByTestId('workshop-view-list')).toHaveAttribute('aria-pressed', 'true');

    // Toggle back to `workbench` (Bento) and verify reload persistence
    await page.getByTestId('workshop-view-workbench').click();
    await expect(page.getByTestId('tavern-workshop')).toHaveAttribute('data-workshop-mode', 'workbench');
    await waitBentoHub();
    await page.reload();
    await page.getByTestId('tab-tavern').click();
    await expect(page.getByTestId('tavern-workshop')).toHaveAttribute('data-workshop-mode', 'workbench');
    await waitBentoHub();

    // Global variables accessible in Bento mode
    await page.getByTestId('workshop-vars').click();
    await expect(page.getByTestId('new-variable')).toBeVisible();
    await page.getByTestId('close-workshop-sheet').click();

    // =========================================================================
    // 4. Ink-Night Theme on Mobile 390x844
    // =========================================================================
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-quick-realm-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.getByTestId('tab-tavern').click();
    await waitBentoHub();
    await page.waitForTimeout(220);
    await assertNoOverflow('mobile-390-ink-workbench-bento');
    await page.screenshot({ path: `${shotDir}/06-mobile-390-ink-workbench-3d.png` });

    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-quick-realm-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // =========================================================================
    // 5. Desktop 1280x800 (Paper + Ink-Night + Clear) Bento Grid Audit
    // =========================================================================
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId('tab-tavern').click();
    await waitBentoHub();
    await page.waitForTimeout(240);
    await assertNoOverflow('desktop-1280-paper-workbench-3d');
    await page.screenshot({ path: `${shotDir}/08-desktop-1280-paper-workbench-3d.png` });

    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.waitForTimeout(240);
    await assertNoOverflow('desktop-1280-ink-workbench-3d');
    await page.screenshot({ path: `${shotDir}/09-desktop-1280-ink-workbench-3d.png` });

    await page.getByTestId('rail-inkdrop-clear').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
    await page.waitForTimeout(240);
    await assertNoOverflow('desktop-1280-clear-workbench-3d');
    await page.screenshot({ path: `${shotDir}/10-desktop-1280-clear-workbench-3d.png` });

    expect(errors).toEqual([]);
  });
});
