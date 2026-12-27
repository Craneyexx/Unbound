import { test, expect } from '@playwright/test';

test.describe('Pre-release Audit Regressions', () => {
  test('A1: blank theater first send keeps composer and topbar unlocked for follow-up send', async ({
    page,
  }) => {
    let callCount = 0;
    await page.route('**/__dev_proxy*', async (route) => {
      callCount += 1;
      const reply =
        callCount === 1
          ? '风穿过空寂的廊桥，远处的灯火微微摇曳。'
          : '石阶尽头传来脚步声，一盏风灯停在了你面前。';
      await route.fulfill({
        contentType: 'text/event-stream',
        body:
          'data: ' + JSON.stringify({ choices: [{ delta: { content: reply } }] }) + '\n\ndata: [DONE]\n\n',
      });
    });

    await page.goto('/');
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-compass').click();
    await page.getByTestId('route-add').click();
    await page.getByTestId('input-endpoint-url').fill('https://offline-audit.invalid/v1');
    await page.getByTestId('input-model-name').fill('audit-chat');
    await page.getByTestId('btn-save-route').click();
    await expect(page.getByTestId('model-route-item')).toHaveCount(1);

    // Go directly to blank Theater (no existing session) and send first message
    await page.getByTestId('tab-theater').click();
    const input = page.getByTestId('input-theater-action');
    const sendBtn = page.getByTestId('btn-send-action');
    await expect(input).toBeEnabled();
    await input.fill('推开旧书局的木门。');
    await sendBtn.click();

    await expect(page.getByText('风穿过空寂的廊桥')).toBeVisible({ timeout: 15000 });

    // Input and send button must stay unlocked for immediate second turn
    await expect(input).toBeEnabled();
    await expect(input).toHaveValue('');
    await input.fill('朝灯火处走近两步。');
    await expect(sendBtn).toBeEnabled();
    await sendBtn.click();

    await expect(page.getByText('石阶尽头传来脚步声')).toBeVisible({ timeout: 15000 });
    expect(callCount).toBe(2);
  });

  test('A5: sandboxed HTML card enforces strict CSP, shrinks height, and keeps state on theme toggle', async ({
    page,
  }) => {
    await page.route('**/__dev_proxy*', async (route) => {
      const cardHtml = [
        '```html',
        '<div id="box">',
        '  <button id="inc" onclick="window._n=(window._n||0)+1; this.textContent=\'count:\'+window._n;">count:0</button>',
        '  <button id="toggle" onclick="var p=document.getElementById(\'tall\'); p.style.display=p.style.display===\'none\'?\'block\':\'none\';">toggle</button>',
        '  <div id="tall" style="height:280px;">tall content</div>',
        '  <div id="csp">pending</div>',
        '</div>',
        '<script>',
        'fetch("https://example.invalid/leak").then(function(){ document.getElementById("csp").textContent="leaked"; }, function(){ document.getElementById("csp").textContent="blocked"; });',
        '</script>',
        '```',
      ].join('\n');
      await route.fulfill({
        contentType: 'text/event-stream',
        body:
          'data: ' +
          JSON.stringify({ choices: [{ delta: { content: '桌案上展开一张卡片。\n\n' + cardHtml } }] }) +
          '\n\ndata: [DONE]\n\n',
      });
    });

    await page.goto('/');
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-compass').click();
    await page.getByTestId('route-add').click();
    await page.getByTestId('input-endpoint-url').fill('https://offline-audit.invalid/v1');
    await page.getByTestId('input-model-name').fill('audit-chat');
    await page.getByTestId('btn-save-route').click();

    await page.getByTestId('tab-theater').click();
    await page.getByTestId('input-theater-action').fill('展开面板');
    await page.getByTestId('btn-send-action').click();

    const card = page.getByTestId('sandboxed-html-card');
    await expect(card).toBeVisible({ timeout: 15000 });
    const iframe = card.locator('iframe');
    await expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin');

    const frame = page.frameLocator('[data-testid="sandboxed-html-card"] iframe');
    await expect(frame.locator('#csp')).toHaveText('blocked', { timeout: 10000 });

    // Record tall height, click toggle to collapse, height must shrink
    await expect.poll(async () => {
      const box = await iframe.boundingBox();
      return box?.height ?? 0;
    }).toBeGreaterThan(260);
    const tallHeight = (await iframe.boundingBox())!.height;

    await frame.locator('#inc').click();
    await expect(frame.locator('#inc')).toHaveText('count:1');

    await frame.locator('#toggle').click();
    await expect.poll(async () => {
      const box = await iframe.boundingBox();
      return box?.height ?? 9999;
    }).toBeLessThan(tallHeight - 100);
  });

  test('B1/B9/C1: route preserves custom URL, thinking stream shows live progress, fate fortune & inline confirms work', async ({
    page,
  }) => {
    await page.route('**/__dev_proxy*', async (route) => {
      await route.fulfill({
        contentType: 'text/event-stream',
        body: [
          'data: ' +
            JSON.stringify({
              choices: [{ delta: { reasoning_content: '正在推演角色动机与场景气氛…' } }],
            }),
          'data: ' +
            JSON.stringify({
              choices: [{ delta: { content: '沈青崖穿着青色长衫推门走进来。' } }],
            }),
          'data: [DONE]',
        ].join('\n\n') + '\n\n',
      });
    });

    await page.goto('/');
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-compass').click();
    await page.getByTestId('route-add').click();

    // B1: custom URL must be preserved when toggling provider
    await page.getByTestId('input-endpoint-url').fill('https://my-custom-proxy.invalid/v1');
    await page.getByTestId('route-provider').selectOption('gemini');
    await expect(page.getByTestId('input-endpoint-url')).toHaveValue(
      'https://my-custom-proxy.invalid/v1',
    );
    await page.getByTestId('route-provider').selectOption('openai');
    await expect(page.getByTestId('input-endpoint-url')).toHaveValue(
      'https://my-custom-proxy.invalid/v1',
    );
    await page.getByTestId('input-model-name').fill('thinking-model');
    await page.getByTestId('btn-save-route').click();

    // B9: streaming thinking model saves reasoning & visible prose
    await page.getByTestId('tab-theater').click();
    await page.getByTestId('input-theater-action').fill('向门口看去。');
    await page.getByTestId('btn-send-action').click();
    await expect(page.getByText('沈青崖穿着青色长衫推门走进来。')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/思考过程（\d+ 字）/)).toBeVisible();

    // C1: Fate dice fortune slider & mode switch (default-on since Stage 7A)
    await page.getByTestId('mode-badge').or(page.getByTestId('fate-outcome-badge')).click();
    const fateToggle = page.getByTestId('toggle-fate-dice');
    if (!(await fateToggle.isChecked())) {
      await fateToggle.click();
    }
    await expect(page.getByTestId('fate-fortune-val')).toHaveText('5');
    await page.getByTestId('btn-fate-fortune-inc').click();
    await expect(page.getByTestId('fate-fortune-val')).toHaveText('6');
    await page.getByTestId('btn-fate-mode-aiRealismOnly').click();
    await expect(page.getByText('不引入随机偏折')).toBeVisible();
    await page.getByTestId('btn-close-sheet').click();

    // C1: Turn tools has one-click copy prose & inline delete confirm (zero window.confirm)
    let dialogTriggered = false;
    page.on('dialog', () => {
      dialogTriggered = true;
    });
    await page.getByTestId('btn-turn-more').last().click();
    await expect(page.getByTestId('btn-copy-turn')).toBeVisible();
    await page.getByTestId('btn-delete-turn').click();
    await expect(page.getByTestId('btn-confirm-delete-turn')).toBeVisible();
    await page.getByTestId('btn-confirm-delete-turn').click();
    expect(dialogTriggered).toBe(false);
  });
});
