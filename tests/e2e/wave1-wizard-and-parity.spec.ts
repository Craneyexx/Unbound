import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const ARTIFACT_DIR =
  'C:\\Users\\78083\\.gemini\\antigravity\\brain\\042596b3-e68c-4384-ac1e-69094e63fd82\\scratch\\wave1';

async function capture(page: Page, name: string) {
  mkdirSync(ARTIFACT_DIR, { recursive: true });
  await page.screenshot({ path: join(ARTIFACT_DIR, name), fullPage: false });
}

test('Wave 1: 4-step FateForge wizard, opening ritual, hide-turn, cast hearing & director queues', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const by = (id: string) => page.getByTestId(id);

  // Import a clean local TXT book so Step 1 has book hero + entry switcher
  await by('tab-bookshelf').click();
  await by('input-import-book').setInputFiles({
    name: '雾港夜行.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      '第1章 雾港敲门声\n\n夜雾压在四楼防盗窗外，走廊里的声控灯灭了三盏。门把手轻轻向下压了一毫米。\n\n第2章 渡口旧灯\n\n次日清晨，雾气散去一半，渡口栈桥上只剩一盏暖黄灯笼还在晃。\n',
      'utf8',
    ),
  });
  await expect(page.getByText('雾港夜行').first()).toBeVisible({ timeout: 10000 });

  // Open redesigned 4-Step Launch Wizard from Theater Lobby
  await by('tab-theater').click();
  if (!(await by('theater-lobby').isVisible().catch(() => false))) {
    await by('btn-theater-back-lobby').click();
  }
  await expect(by('theater-lobby')).toBeVisible();
  await by('btn-lobby-start-book').click();
  await expect(by('story-launch-wizard')).toBeVisible();
  await expect(by('wizard-ink-backdrop')).toBeVisible();
  await expect(by('wizard-live-nameplate')).toBeVisible();

  // Verify NO 4 anti-OOC situational questions exist anywhere
  await expect(by('story-launch-wizard')).not.toContainText('防 OOC 情境');

  // Step 1: Fill identity & verify opt-in auto-deconstruct toggle defaults OFF
  await expect(by('wizard-toggle-auto-decon').locator('input')).not.toBeChecked();
  await by('wizard-input-rolename').fill('沈惊蛰');
  await by('wizard-input-appearance').fill('青衫旧伞，眉眼冷淡');

  if (browserName === 'chromium') {
    await page.evaluate(() => { const b = document.querySelector('.wiz-body'); if (b) b.scrollTop = 0; });
    await page.waitForTimeout(200);
    await capture(page, '01-mobile-390-paper-wiz-step1.png');
  }

  // Step 2: Continuous numeric draggable slider (-100..+100) + Restored Entry Hook card
  await by('wizard-btn-next').click();
  await expect(by('wizard-pane-step2')).toBeVisible();
  await by('compass-slider-speechTone').fill('78');
  await expect(by('compass-value-speechTone')).toContainText('嘴欠逗趣 +78');
  // Regression: passing through +1/+2 must NOT jump to +45/+85!
  await by('compass-slider-socialBias').fill('2');
  await expect(by('compass-value-socialBias')).toContainText('偏心双标 +2');
  await by('compass-slider-ambitionPace').fill('-64');
  await expect(by('compass-value-ambitionPace')).toContainText('懒散乐子 -64');
  await by('wizard-input-bias').fill('对漂亮女孩怜香惜玉，对坏心眼的男人重拳出击，其他人关我屁事');
  await by('wizard-input-entry-hook').fill('在苍梧偏峰随师长修行，欲查清雾港旧案');
  const step2Overflow = await page.evaluate(() => {
    const card = document.querySelector('.wiz-card');
    const preview = document.querySelector('.wiz-compass-preview');
    return {
      card: card ? card.scrollWidth > card.clientWidth + 2 : false,
      preview: preview ? preview.scrollWidth > preview.clientWidth + 2 : false,
    };
  });
  expect(step2Overflow.card).toBe(false);
  expect(step2Overflow.preview).toBe(false);
  if (browserName === 'chromium') {
    await page.evaluate(() => { const b = document.querySelector('.wiz-body'); if (b) b.scrollTop = 0; });
    await page.waitForTimeout(200);
    await capture(page, '02-mobile-390-paper-wiz-step2.png');
  }

  // Step 3: Realm blank card + Companion + zero horizontal overflow on long origin chips
  await by('wizard-btn-next').click();
  await expect(by('wizard-pane-step3')).toBeVisible();
  const step3Overflow = await page.evaluate(() => {
    const card = document.querySelector('.wiz-card');
    return card ? card.scrollWidth > card.clientWidth + 2 : false;
  });
  expect(step3Overflow).toBe(false);
  await by('wizard-toggle-companion').click();
  await by('wizard-companion-name').fill('林素衣');
  if (browserName === 'chromium') {
    await page.evaluate(() => { const b = document.querySelector('.wiz-body'); if (b) b.scrollTop = 0; });
    await page.waitForTimeout(200);
    await capture(page, '03-mobile-390-paper-wiz-step3.png');
  }

  // Step 4: 3-tab Forge Workbench (筋骨 / 特质 / 奇物) — opening merged beside launch CTA
  await by('wizard-btn-next').click();
  await expect(by('wizard-pane-step4')).toBeVisible();
  await expect(by('wizard-build-summary')).toContainText('沈惊蛰');
  await expect(by('wizard-tab-attributes')).toBeVisible();
  await expect(by('wizard-tab-traits')).toBeVisible();
  await expect(by('wizard-tab-keepsakes')).toBeVisible();
  await expect(by('wizard-tab-opening')).toHaveCount(0);
  await expect(by('wizard-toggle-ai-opening')).toBeVisible();
  if (browserName === 'chromium') {
    await capture(page, '04-mobile-390-paper-wiz-step4-attrs.png');
  }

  // Trait Blind Box holographic card flip inside 特质 tab
  await by('wizard-tab-traits').click();
  await by('wizard-btn-roll-trait').click();
  const traitStage = by('blindbox-trait-stage');
  await expect(traitStage).toBeVisible();
  await expect(traitStage).toHaveAttribute('data-flip-state', 'revealed', { timeout: 4000 });
  if (browserName === 'chromium') {
    await traitStage.scrollIntoViewIfNeeded();
    await capture(page, '05-mobile-390-paper-wiz-blindbox.png');
  }
  await by('btn-accept-rolled-trait').click();

  // Optional collapsed manual opening drawer check
  await by('wizard-btn-toggle-manual-opening').click();
  await expect(by('wizard-manual-opening-box')).toBeVisible();
  await by('wizard-textarea-opening').fill('');
  await by('wizard-btn-toggle-manual-opening').click();
  if (browserName === 'chromium') {
    await capture(page, '06-mobile-390-paper-wiz-step4-launchbar.png');
  }

  // Launch -> verify Curtain Reveal appears & can be tapped to skip + Act 1 Masthead visible
  await by('wizard-btn-launch').click();
  await expect(by('story-launch-wizard')).toHaveCount(0);
  const curtain = by('opening-curtain-overlay');
  if (await curtain.isVisible().catch(() => false)) {
    await curtain.click();
  }
  await expect(by('opening-act1-masthead')).toBeVisible();
  await expect(by('opening-quick-strip')).toBeVisible();
  if (browserName === 'chromium') {
    await capture(page, '07-mobile-390-paper-theater-opening.png');
  }

  // Per-turn "对 AI 隐藏此楼层" toggle & badge + opening prologue label (序幕, not 第 1 幕!)
  await by('theater-turn').first().getByTestId('btn-turn-more').click();
  await expect(by('btn-fork-turn')).toContainText('从序幕分叉');
  await by('btn-toggle-hide-turn').click();
  await expect(by('turn-hidden-badge')).toBeVisible();
  await expect(by('theater-turn').first()).toHaveAttribute('data-hidden-from-ai', 'true');

  // Cast Studio -> 所闻 (hearing) tab add & save
  await by('theater-stage').evaluate((el) => {
    el.scrollTop = 0;
  });
  await by('btn-open-theater-drawer').click();
  await by('drawer-tab-cast').click();
  await expect(by('cast-dossier-section')).toBeVisible();
  await by('cast-dossier-section').getByText('林素衣').first().click();
  if (await by('btn-enter-cast-edit').isVisible().catch(() => false)) {
    await by('btn-enter-cast-edit').click();
  }
  await by('cast-tab-hearing').click();
  await by('input-cast-knowledge-boundary').fill('尚不知主角来自异世');
  await by('input-cast-hearing-fact').fill('亲眼看见雾港渡口门锁微动');
  await by('btn-add-cast-hearing').click();
  await expect(by('cast-hearing-list')).toContainText('亲眼看见雾港渡口门锁微动');
  if (browserName === 'chromium') {
    await capture(page, '08-mobile-390-paper-cast-hearing.png');
  }
  await by('btn-add-cast').click();
  await page.getByRole('button', { name: '关闭' }).click();

  // Director Studio -> Manual-Consent Portrait Queue + Location Archive
  await by('btn-open-theater-drawer').click();
  await by('drawer-tab-cinema').click();
  await expect(by('cinema-portrait-queue')).toBeVisible();
  await expect(by('cinema-portrait-queue')).toContainText('林素衣');
  await by('cinema-tab-locations').click();
  await expect(by('cinema-location-archive')).toBeVisible();
  await by('input-cinema-location-name').fill('西渡口');
  await by('input-cinema-location-atmo').fill('冷雨暖灯');
  await by('input-cinema-location').fill('旧木栈桥与摇晃灯笼');
  await by('btn-add-location').click();
  await expect(by('cinema-location-item')).toContainText('西渡口');
  if (browserName === 'chromium') {
    await capture(page, '09-mobile-390-paper-cinema-archive.png');
  }
  await by('btn-save-cinema').click();
  await page.getByRole('button', { name: '关闭' }).click();

  // Desktop 1280x800 + Ink-Night visual audit of redesigned 2-column Split-Desk Atelier Wizard
  if (browserName === 'chromium') {
    await by('btn-theater-back-lobby').click();
    await by('tab-settings').click();
    await by('settings-appearance').click();
    await by('btn-theme-ink').click();
    await by('tab-theater').click();
    await by('btn-lobby-start-book').click();
    await by('wizard-input-rolename').fill('沈惊蛰');
    await by('wizard-step-2').click();
    await by('compass-slider-speechTone').fill('78');
    await by('compass-slider-conflictMethod').fill('-52');
    await by('wizard-step-4').click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(300);
    await capture(page, '10-desktop-1280-ink-wiz-step4.png');
    await by('wizard-step-2').click();
    await page.waitForTimeout(260);
    await capture(page, '10b-desktop-1280-ink-wiz-step2.png');
    await by('wizard-btn-close').click();
    await by('rail-inkdrop-paper').click();
    await by('btn-lobby-start-book').click();
    await by('wizard-input-rolename').fill('沈惊蛰');
    await by('wizard-step-2').click();
    await by('compass-slider-speechTone').fill('78');
    await by('compass-slider-conflictMethod').fill('-52');
    await by('wizard-step-4').click();
    await page.waitForTimeout(300);
    await capture(page, '11-desktop-1280-paper-wiz-step4.png');
  }
});

test('Wave 1: Direct Theater Act 1 live streaming with instant skip to local opening', async ({
  page,
  browserName,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });

  // Deterministic gate on /__dev_proxy (and direct URL fallback) so streaming bar stays visible
  let releaseMock!: () => void;
  const mockGate = new Promise<void>((resolve) => {
    releaseMock = resolve;
  });
  const handleSlowRoute = async (route: import('@playwright/test').Route) => {
    await Promise.race([mockGate, new Promise((r) => setTimeout(r, 15_000))]);
    try {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body:
          'data: {"choices":[{"delta":{"content":"雨夜长街的灯火一盏盏熄灭，远处钟声缓缓敲响。"}}]}\n\n' +
          'data: {"choices":[{"finish_reason":"stop","delta":{}}]}\n\n' +
          'data: [DONE]\n\n',
      });
    } catch {
      // Request was aborted by skip action — expected.
    }
  };
  await page.route('**/__dev_proxy**', async (route) => {
    const reqUrl = route.request().url();
    const targetHeader = route.request().headers()['x-unbound-target'] ?? '';
    const postData = route.request().postData() ?? '';
    if (
      reqUrl.includes('mock-slow-opening.local') ||
      targetHeader.includes('mock-slow-opening.local') ||
      postData.includes('slow-opening-model')
    ) {
      await handleSlowRoute(route);
      return;
    }
    await route.continue();
  });
  await page.route('https://mock-slow-opening.local/v1/chat/completions', handleSlowRoute);

  await page.goto('/');
  const by = (id: string) => page.getByTestId(id);

  // Configure chat model pointing to slow mock SSE endpoint
  await by('tab-settings').click();
  await by('settings-go-workshop-compass').click();
  await by('route-add').click();
  await by('input-route-label').fill('SlowMock');
  await by('input-endpoint-url').fill('https://mock-slow-opening.local/v1');
  await page.getByLabel('独立密钥').fill('sk-slow-mock');
  await by('input-model-name').fill('slow-opening-model');
  await by('btn-save-route').click();
  await expect(by('model-route-item')).toHaveCount(1);

  // Launch Wizard from Theater Lobby
  await by('tab-theater').click();
  if (!(await by('theater-lobby').isVisible().catch(() => false))) {
    await by('btn-theater-back-lobby').click();
  }
  await by('btn-lobby-start-book').click();
  await by('wizard-input-rolename').fill('江听雪');
  await by('wizard-step-4').click();

  // Toggle defaults ON when chat model is configured
  await expect(by('wizard-toggle-ai-opening').locator('input')).toBeChecked();

  // Launch immediately enters Theater & shows streaming bar with skip CTA
  await by('wizard-btn-launch').click();
  await expect(by('story-launch-wizard')).toHaveCount(0);
  await expect(by('theater-opening-stream-bar')).toBeVisible({ timeout: 5000 });
  await expect(by('btn-skip-ai-opening')).toBeVisible();

  if (browserName === 'chromium') {
    await capture(page, '12-mobile-390-paper-theater-ai-streaming.png');
  }

  // Click skip -> aborts stream cleanly & preserves local offline Act 1 prose
  await by('btn-skip-ai-opening').click();
  releaseMock();
  await expect(by('theater-opening-stream-bar')).toHaveCount(0);
  await expect(by('theater-stage')).toContainText('江听雪');
  await expect(by('theater-stage')).toContainText('入卷序幕');
});

test('Wave 1: Portal opening stage never bounces back to top after scrolling to bottom', async ({
  page,
  browserName,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  const by = (id: string) => page.getByTestId(id);

  // Import a book with long Chapter 1 excerpt so Theater overflows vertically alongside TheaterPortalStage
  await by('tab-bookshelf').click();
  const longBody = Array.from(
    { length: 24 },
    (_, i) => `第${i + 1}段：大昌市七中的日光灯管发出低微嗡鸣，夜雾顺着半开的推拉窗缓缓涌入教室。`,
  ).join('\n\n');
  await by('input-import-book').setInputFiles({
    name: '长篇防回弹测试.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(`第1章 夜雾教室\n\n${longBody}\n`, 'utf8'),
  });
  await expect(page.getByText('长篇防回弹测试').first()).toBeVisible({ timeout: 10000 });

  await by('tab-theater').click();
  if (!(await by('theater-lobby').isVisible().catch(() => false))) {
    await by('btn-theater-back-lobby').click();
  }
  await by('btn-lobby-start-book').click();
  await by('wizard-input-rolename').fill('月');
  await by('wizard-step-4').click();
  await by('wizard-btn-toggle-manual-opening').click();
  await by('wizard-textarea-opening').fill(longBody);
  await by('wizard-btn-launch').click();

  await expect(by('theater-opening-folio')).toBeVisible();
  // Portal right page should read `序幕`, NOT `第一幕`
  await expect(by('theater-opening-folio')).toContainText('序幕');

  // Scroll all the way to the bottom and verify it stays there even after layout settles
  const scrollMetrics = await page.evaluate(async () => {
    const stage = document.querySelector<HTMLElement>('.ub-theater-scroll');
    if (!stage) return null;
    stage.scrollTop = stage.scrollHeight;
    stage.dispatchEvent(new Event('scroll'));
    // Force a simulated ResizeObserver tick by toggling padding briefly on inner paper
    const paper = stage.querySelector<HTMLElement>('.st-paper');
    if (paper) {
      paper.style.paddingBottom = '24px';
      await new Promise((r) => setTimeout(r, 80));
      paper.style.paddingBottom = '';
    }
    await new Promise((r) => setTimeout(r, 350));
    return { scrollTop: stage.scrollTop, scrollHeight: stage.scrollHeight, clientHeight: stage.clientHeight };
  });
  expect(scrollMetrics).not.toBeNull();
  expect(scrollMetrics!.scrollHeight).toBeGreaterThan(scrollMetrics!.clientHeight + 120);
  expect(scrollMetrics!.scrollTop).toBeGreaterThan(100);

  if (browserName === 'chromium') {
    await capture(page, '13-desktop-1280-portal-stays-at-bottom.png');
  }
});
