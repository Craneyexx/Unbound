import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { clickMainTab } from './navHelper.js';

test.describe('Stage 5C — Universal 3D Physical Fate Dice (WebGL, Flick Physics, GPU Cleanup & 2D Fallback)', () => {
  test('renders 3D beveled dodecahedron across Paper & Ink-Night (1280x800 + 390x844), supports drag-flick, cleans up WebGL contexts, and degrades cleanly under Reduced Motion', async ({
    page,
    browserName,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const shotDir = `artifacts/stage5c/${browserName}`;
    mkdirSync(shotDir, { recursive: true });

    test.setTimeout(90_000);
    let chatHits = 0;
    await page.route('**/__dev_proxy*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const target = reqUrl.searchParams.get('target') || '';
      if (target.endsWith('/chat/completions')) {
        const raw = route.request().postData() || '';
        if (raw.includes('统一幕后场记总管')) {
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream; charset=utf-8',
            body:
              'data: ' +
              JSON.stringify({
                choices: [{ delta: { content: '{"dialogueSpeakers":{}}' }, finish_reason: null }],
              }) +
              '\n\ndata: [DONE]\n\n',
          });
          return;
        }
        chatHits += 1;
        const sse =
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  content: `第 ${chatHits} 幕：渡口雾色渐散，灯影在青石阶上轻轻一晃，局势随之流转。`,
                },
              },
            ],
          })}\n\n` + `data: [DONE]\n\n`;
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sse,
        });
        return;
      }
      await route.continue();
    });

    // 1. Desktop 1280x800 setup: add mock route, create theater session, enable Fate Dice
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Zero WebGL contexts on idle launch
    const idleMetrics = await page.evaluate(
      () => (window as unknown as { __ubDiceMetrics?: { activeContexts: number } }).__ubDiceMetrics,
    );
    expect(idleMetrics?.activeContexts ?? 0).toBe(0);

    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-compass').click();
    await page.getByTestId('route-add').click();
    await page.getByTestId('input-endpoint-url').fill('https://mock-stage5c.local/v1');
    await page.getByTestId('input-model-name').fill('stage5c-model');
    await page.getByTestId('btn-save-route').click();

    await page.getByTestId('tab-theater').click();
    await page.getByTestId('btn-open-theater-drawer').click();
    await page.getByTestId('btn-new-session').click();
    await page.getByTestId('btn-open-theater-drawer').click();
    await page.getByTestId('drawer-tab-mode').click();
    const fateToggle = page.getByTestId('toggle-fate-dice');
    if (!(await fateToggle.isChecked())) {
      await fateToggle.click();
    }

    // Preview trigger visible right inside Fate Dice settings
    await expect(page.getByTestId('btn-preview-fate-dice')).toBeVisible();
    await page.getByTestId('btn-close-sheet').click();

    // Dedicated faceted prism trigger visible in Theater header
    await expect(page.getByTestId('btn-open-fate-dice')).toBeVisible();

    // 2. Open Interactive 3D Fate Dice (Desktop 1280x800, Paper theme)
    await page.getByTestId('btn-open-fate-dice').click();
    const stage = page.getByTestId('fate-dice-stage');
    await expect(stage).toBeVisible();
    await page.waitForTimeout(260);

    // Check WebGL vs 2D renderer status
    const rendererKind = await stage.getAttribute('data-dice-renderer');
    if (rendererKind === 'webgl-3d') {
      const canvas = page.getByTestId('fate-dice-canvas');
      await expect(canvas).toBeVisible();
      const activeWhileOpen = await page.evaluate(
        () =>
          (window as unknown as { __ubDiceMetrics?: { activeContexts: number } }).__ubDiceMetrics
            ?.activeContexts ?? 0,
      );
      expect(activeWhileOpen).toBe(1);
    }

    // Perform a real drag-and-flick gesture across the 3D arena
    const arena = page.getByTestId('fate-dice-arena');
    const arenaBox = await arena.boundingBox();
    expect(arenaBox).not.toBeNull();
    if (arenaBox) {
      const sx = arenaBox.x + arenaBox.width * 0.38;
      const sy = arenaBox.y + arenaBox.height * 0.65;
      await page.mouse.move(sx, sy);
      await page.mouse.down();
      await page.mouse.move(sx + 92, sy - 78, { steps: 6 });
      await page.mouse.up();
    }

    // Wait for natural rigid-body physics convergence & causal verdict reveal
    await expect(stage).toHaveAttribute('data-dice-phase', 'settled', { timeout: 6000 });
    await expect(page.getByTestId('fate-dice-verdict')).toBeVisible();
    await expect(page.getByTestId('fate-dice-delta')).toContainText('面');
    const settledFace = Number(await stage.getAttribute('data-dice-face'));
    expect(settledFace).toBeGreaterThanOrEqual(1);
    expect(settledFace).toBeLessThanOrEqual(12);

    await page.waitForTimeout(280);
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-dice-settled.png` });

    // Commit hand-rolled outcome for next turn -> collapses & releases WebGL GPU context
    await page.getByTestId('btn-dice-commit').click();
    await expect(stage).toHaveCount(0, { timeout: 3000 });

    const metricsAfterClose = await page.evaluate(
      () =>
        (
          window as unknown as {
            __ubDiceMetrics?: { activeContexts: number; totalCreated: number; totalDisposed: number };
          }
        ).__ubDiceMetrics,
    );
    if (metricsAfterClose) {
      expect(metricsAfterClose.activeContexts).toBe(0);
      expect(metricsAfterClose.totalDisposed).toBe(metricsAfterClose.totalCreated);
    }

    // Send turn consuming pre-rolled causal outcome (0 extra API calls!)
    await page.getByTestId('input-theater-action').fill('冒雨快步踏上渡口石阶查探船舱');
    await page.getByTestId('btn-send-action').click();
    await expect(page.getByTestId('theater-stage')).toContainText('第 1 幕');
    await expect(page.getByTestId('fate-outcome-badge')).toBeVisible();
    expect(chatHits).toBe(1);

    // 3. Switch to Ink-Night (Desktop 1280x800) -> open & roll obsidian-gold 3D prism
    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.getByTestId('btn-open-fate-dice').click();
    await expect(stage).toBeVisible();
    await page.waitForTimeout(260);
    const inkDesktopDiag = await page.evaluate(() => ({
      renderer: document.querySelector('[data-testid="fate-dice-stage"]')?.getAttribute('data-dice-renderer'),
      reason: (window as unknown as { __ubDiceFallbackReason?: string }).__ubDiceFallbackReason ?? null,
    }));
    if (rendererKind === 'webgl-3d') {
      expect(inkDesktopDiag.renderer, `Unexpected 2D fallback on ink-night desktop: ${inkDesktopDiag.reason}`).toBe('webgl-3d');
    }
    await page.getByTestId('btn-dice-roll').click();
    await expect(stage).toHaveAttribute('data-dice-phase', 'settled', { timeout: 6000 });
    await page.waitForTimeout(280);
    await page.screenshot({ path: `${shotDir}/desktop-1280-ink-dice-settled.png` });
    await page.getByTestId('btn-dice-close').click();
    await expect(stage).toHaveCount(0, { timeout: 3000 });

    // 4. Mobile 390x844 audit (Ink-Night + Paper, interactive & non-blocking auto-roll)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);

    // Open in Ink-Night on 390x844
    await page.getByTestId('btn-open-fate-dice').click();
    await expect(stage).toBeVisible();
    await page.waitForTimeout(260);
    const inkMobileDiag = await page.evaluate(() => ({
      renderer: document.querySelector('[data-testid="fate-dice-stage"]')?.getAttribute('data-dice-renderer'),
      reason: (window as unknown as { __ubDiceFallbackReason?: string }).__ubDiceFallbackReason ?? null,
    }));
    if (rendererKind === 'webgl-3d') {
      expect(inkMobileDiag.renderer, `Unexpected 2D fallback on ink-night mobile: ${inkMobileDiag.reason}`).toBe('webgl-3d');
    }
    await page.getByTestId('btn-dice-roll').click();
    await expect(stage).toHaveAttribute('data-dice-phase', 'settled', { timeout: 6000 });
    await page.waitForTimeout(280);
    const mobileNoOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(mobileNoOverflow).toBe(true);
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-dice-settled.png` });
    await page.getByTestId('btn-dice-close').click();
    await expect(stage).toHaveCount(0, { timeout: 3000 });

    // Switch back to Paper via Settings -> Appearance
    await clickMainTab(page, 'tab-settings');
    if (await page.getByTestId('settings-appearance').isVisible()) {
      await page.getByTestId('settings-appearance').click();
    }
    await page.getByTestId('btn-theme-paper').click();
    await clickMainTab(page, 'tab-theater');
    await page.waitForTimeout(180);

    // Open in Paper on 390x844
    await page.getByTestId('btn-open-fate-dice').click();
    await expect(stage).toBeVisible();
    await page.waitForTimeout(260);
    const paperMobileDiag = await page.evaluate(() => ({
      renderer: document.querySelector('[data-testid="fate-dice-stage"]')?.getAttribute('data-dice-renderer'),
      reason: (window as unknown as { __ubDiceFallbackReason?: string }).__ubDiceFallbackReason ?? null,
    }));
    if (rendererKind === 'webgl-3d') {
      expect(paperMobileDiag.renderer, `Unexpected 2D fallback on paper mobile: ${paperMobileDiag.reason}`).toBe('webgl-3d');
    }
    await page.getByTestId('btn-dice-roll').click();
    await expect(stage).toHaveAttribute('data-dice-phase', 'settled', { timeout: 6000 });
    await page.waitForTimeout(280);
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-dice-settled.png` });
    await page.getByTestId('btn-dice-close').click();
    await expect(stage).toHaveCount(0, { timeout: 3000 });

    // Test non-blocking Auto-Roll on live turn send + tap-to-skip
    await page.getByTestId('input-theater-action').fill('拔出腰间短刀劈开暗门木栓');
    await page.getByTestId('btn-send-action').click();
    await expect(page.getByTestId('fate-dice-stage')).toBeVisible({ timeout: 4000 });
    await expect(page.getByTestId('fate-dice-stage')).toHaveAttribute('data-dice-mode', 'auto');
    // Tap skip -> settles immediately -> tap again collapses
    await page.getByTestId('btn-dice-skip').click();
    await expect(page.getByTestId('fate-dice-verdict')).toBeVisible();
    await page.getByTestId('btn-dice-skip').click();
    await expect(page.getByTestId('fate-dice-stage')).toHaveCount(0, { timeout: 6000 });
    await expect(page.getByTestId('theater-stage')).toContainText('第 2 幕：渡口雾色渐散');
    expect(chatHits).toBe(2);

    // Confirm 0 active WebGL contexts remain after auto-roll dismissal
    const metricsAfterAuto = await page.evaluate(
      () =>
        (
          window as unknown as {
            __ubDiceMetrics?: { activeContexts: number; totalCreated: number; totalDisposed: number };
          }
        ).__ubDiceMetrics,
    );
    if (metricsAfterAuto) {
      expect(metricsAfterAuto.activeContexts).toBe(0);
      expect(metricsAfterAuto.totalDisposed).toBe(metricsAfterAuto.totalCreated);
    }

    // 5. Reduced-Motion 2D Geometric Seal Fallback (zero WebGL created)
    const createdBeforeReduced = metricsAfterAuto?.totalCreated ?? 0;
    await clickMainTab(page, 'tab-settings');
    if (await page.getByTestId('settings-back').isVisible()) {
      await page.getByTestId('settings-back').click();
    }
    await page.getByTestId('settings-reading-craft').click();
    await page.getByTestId('switch-reduced-motion').click();
    await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
    await clickMainTab(page, 'tab-theater');

    await page.getByTestId('btn-open-fate-dice').click();
    await expect(stage).toHaveAttribute('data-dice-renderer', '2d-fallback');
    await expect(page.getByTestId('fate-dice-2d-fallback')).toBeVisible();
    await page.getByTestId('btn-dice-roll').click();
    await expect(stage).toHaveAttribute('data-dice-phase', 'settled');
    await expect(page.getByTestId('fate-dice-verdict')).toBeVisible();
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-dice-2d-fallback.png` });
    await page.getByTestId('btn-dice-close').click();
    await expect(stage).toHaveCount(0);

    const createdAfterReduced = await page.evaluate(
      () =>
        (window as unknown as { __ubDiceMetrics?: { totalCreated: number } }).__ubDiceMetrics
          ?.totalCreated ?? 0,
    );
    expect(createdAfterReduced).toBe(createdBeforeReduced);

    expect(errors).toEqual([]);
  });
});
