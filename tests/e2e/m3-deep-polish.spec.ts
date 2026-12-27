import { expect, test } from '@playwright/test';

const MINIMAL_VALID_TTF = Buffer.from([
  0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x10, 0x00, 0x00, 0x00, 0x00,
  0x68, 0x65, 0x61, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x1c,
]);

test.describe('M3 Deep Polish — Reader Depth, Tabbed Drawer & Multi-Cast Group Theater', () => {
  test('Reader supports custom per-book local fonts (dedup + reset), smooth Auto-Read pill & System TTS pill', async ({
    page,
  }) => {
    await page.goto('/');

    // Import a multi-paragraph TXT book
    const txtContent = [
      '第一章 雨夜纸灯',
      '',
      '仪器读数是 3.14 毫西弗。沈青崖轻声说：“别回头！”随后迈步踏入长街雾气之中。',
      '',
      ...Array.from({ length: 18 }, (_, i) => `第 ${i + 1} 段青石街巷记录，细雨落满屋檐。`),
    ].join('\n');

    await page.setInputFiles('input[type="file"][accept*=".epub"]', {
      name: '深读试炼.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(txtContent, 'utf8'),
    });
    await expect(page.getByTestId('book-card').first()).toContainText('深读试炼');

    // Verify bookshelf fine-press hardcover reading ribbon exists on Reading Desk card
    await expect(page.locator('[data-testid="book-reading-ribbon"]').first()).toBeVisible();

    // Open book
    await page.locator('[data-testid="btn-open-book"]').first().click();
    await expect(page.getByTestId('txt-reader-content')).toBeVisible();

    // Open HUD -> Typography & Fonts sheet
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-open-typography').click();
    await expect(page.getByTestId('reader-typography-sheet')).toBeVisible();
    await expect(page.getByTestId('reader-typography-preview')).toBeVisible();
    await expect(page.getByTestId('reader-fonts-panel')).toBeVisible();

    // Import valid TTF font -> applied immediately
    await page.getByTestId('input-import-font').setInputFiles({
      name: 'WenKai_Test.ttf',
      mimeType: 'font/ttf',
      buffer: MINIMAL_VALID_TTF,
    });
    await expect(page.getByTestId('user-font-item')).toHaveCount(1);
    await expect(page.getByTestId('font-notice')).toContainText('WenKai Test');
    await expect(page.locator('article.ub-txt-article')).toHaveAttribute(
      'data-custom-font',
      /^ub_font_/,
    );

    // Import identical font again -> deduplicated, still 1 font
    await page.getByTestId('input-import-font').setInputFiles({
      name: 'WenKai_Duplicate.ttf',
      mimeType: 'font/ttf',
      buffer: MINIMAL_VALID_TTF,
    });
    await expect(page.getByTestId('user-font-item')).toHaveCount(1);
    await expect(page.getByTestId('font-notice')).toContainText('已复用相同字体');

    // Reset to follow book font
    await page.getByTestId('btn-font-follow-book').click();
    await expect(page.locator('article.ub-txt-article')).toHaveAttribute('data-custom-font', '');

    // Close typography sheet -> start Auto-Read -> adjust speed -> stop
    await page.getByTestId('btn-close-typography-sheet').click();
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-reader-autoread').click();
    await expect(page.getByTestId('reader-autoread-pill')).toBeVisible();
    await page.getByTestId('btn-autoread-faster').click();
    await expect(page.getByTestId('autoread-speed-val')).toContainText('48px/s');
    await page.getByTestId('btn-autoread-stop').click();
    await expect(page.getByTestId('reader-autoread-pill')).toBeHidden();

    // Start System TTS -> verify pill & current phrase -> stop
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-reader-tts').click();
    await expect(page.getByTestId('reader-tts-pill')).toBeVisible();
    await expect(page.getByTestId('tts-current-phrase')).toContainText('第一章');
    await page.getByTestId('btn-tts-stop').click();
    await expect(page.getByTestId('reader-tts-pill')).toBeHidden();
  });

  test('Theater Drawer tabs, Multi-Cast Group Speaker cycling, focused prompt & live localVars editor', async ({
    page,
  }) => {
    let capturedPromptText = '';
    await page.route('**/__dev_proxy*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const targetUrl = reqUrl.searchParams.get('target') ?? '';
      if (targetUrl.endsWith('/chat/completions')) {
        const body = route.request().postDataJSON() as {
          messages?: Array<{ role: string; content: string }>;
        };
        const text = (body.messages ?? []).map((m) => m.content).join('\n');
        if (text.includes('统一幕后场记总管')) {
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream; charset=utf-8',
            body: `data: ${JSON.stringify({ choices: [{ delta: { content: '{"dialogueSpeakers":{}}' }, finish_reason: null }] })}\n\ndata: [DONE]\n\n`,
          });
          return;
        }
        capturedPromptText = text;
        const sse = [
          `data: ${JSON.stringify({ choices: [{ delta: { content: '陆九渊合上账簿，轻叹道：“此事不可操之过急。”' }, finish_reason: null }] })}\n\n`,
          'data: [DONE]\n\n',
        ].join('');
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sse,
        });
        return;
      }
      await route.continue();
    });

    await page.goto('/');

    // Configure mock model profile in Settings
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-compass').click();
    await page.getByTestId('route-add').click();
    await page.getByTestId('input-endpoint-url').fill('https://mock.unbound.test/v1');
    await page.getByTestId('input-model-name').fill('mock-group-model');
    await page.getByTestId('btn-save-route').click();
    await expect(page.getByTestId('model-route-item')).toHaveCount(1);

    // Go to Theater, create session, & open Drawer
    await page.getByTestId('tab-theater').click();
    await page.getByTestId('btn-open-theater-drawer').click();
    await page.getByTestId('btn-new-session').click();
    await page.getByTestId('btn-open-theater-drawer').click();
    await expect(page.getByTestId('theater-drawer')).toBeVisible();

    // Test Drawer Tab Filtering: switch to 会话 -> cast section hidden, vars visible -> add/delete var
    await page.getByTestId('drawer-tab-session').click();
    await expect(page.getByTestId('cast-dossier-section')).toHaveCount(0);
    await expect(page.getByTestId('session-vars-section')).toBeVisible();

    await page.getByTestId('btn-toggle-var-editor').click();
    await page.getByTestId('input-var-key').fill('weather');
    await page.getByTestId('input-var-val').fill('夜雨');
    await page.getByTestId('btn-add-var').click();
    await expect(page.getByTestId('session-var-pill')).toContainText('weather=夜雨');

    await page.getByTestId('btn-edit-var').first().click();
    await page.getByTestId('input-var-val').fill('天晴');
    await page.getByTestId('btn-add-var').click();
    await expect(page.getByTestId('session-var-pill')).toContainText('weather=天晴');
    await page.getByTestId('btn-delete-var').first().click();
    await page.getByTestId('btn-cancel-delete-var').click();
    await expect(page.getByTestId('session-var-pill')).toContainText('weather=天晴');
    await page.getByTestId('btn-delete-var').first().click();
    await page.getByTestId('btn-confirm-delete-var').click();
    await expect(page.getByTestId('session-var-pill')).toHaveCount(0);

    // Switch to 人物 tab -> add 2 cast members
    await page.getByTestId('btn-sheet-back').click();
    await page.getByTestId('drawer-tab-cast').click();
    await expect(page.getByTestId('cast-dossier-section')).toBeVisible();
    await expect(page.getByTestId('memory-ledger-section')).toHaveCount(0);

    await page.getByTestId('btn-new-cast').click();
    await page.getByTestId('input-cast-name').fill('沈青崖');
    await page.getByTestId('cast-tab-appearance').click();
    await page.getByTestId('input-cast-outfit').fill('藏青粗布长衫');
    await page.getByTestId('btn-add-cast').click();

    await page.getByTestId('btn-new-cast').click();
    await page.getByTestId('input-cast-name').fill('陆九渊');
    await page.getByTestId('cast-tab-appearance').click();
    await page.getByTestId('input-cast-outfit').fill('灰布长袍');
    await page.getByTestId('btn-add-cast').click();
    await expect(page.getByTestId('cast-dossier-item')).toHaveCount(2);

    // Enable Plan A Group Chat Mode explicitly -> verify Group Speaker Strip appears with 2 speakers
    await page.getByTestId('btn-sheet-back').click();
    await page.getByTestId('drawer-tab-mode').click();
    await page.getByTestId('toggle-group-chat-mode').click();
    await page.getByRole('button', { name: '关闭' }).click();
    await expect(page.getByTestId('group-speaker-strip')).toBeVisible();
    await expect(page.getByTestId('speaker-chip')).toHaveCount(2);

    // Cycle speaker twice -> selects 沈青崖 then 陆九渊
    await page.getByTestId('btn-cycle-speaker').click();
    await page.getByTestId('btn-cycle-speaker').click();

    // Send prompt -> verify focused speaker prompt sent & turn attributed to 陆九渊
    await page.getByTestId('input-theater-action').fill('请问账簿上的数目对得上吗？');
    await page.getByTestId('btn-send-action').click();
    await expect(page.getByTestId('theater-stage')).toContainText('此事不可操之过急');
    expect(capturedPromptText).toContain('本轮指定主讲角色：陆九渊');
    expect(capturedPromptText).toContain('灰布长袍');

    // Open Stage Menu -> jump to standalone Log Center to inspect WorldBook hits
    await page.getByTestId('btn-open-theater-drawer').click();
    await expect(page.getByTestId('drawer-tab-logs')).toHaveCount(0);
    await page.getByTestId('btn-menu-open-log-center').click();
    await expect(page.getByTestId('workshop-compass-logs-host')).toBeVisible();
    await expect(page.getByTestId('worldbook-hits-section')).toBeVisible();
  });
});
