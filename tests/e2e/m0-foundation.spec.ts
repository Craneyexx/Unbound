import { expect, test } from '@playwright/test';

test.describe('Unbound M0 Foundation', () => {
  test('persists theme/custom CSS, passes storage/vault probe, and streams real SSE without scroll jump', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: /未完/ })).toBeVisible();

    // 1. Switch to Settings tab, toggle Ink Night, inject custom CSS, and run storage/file/vault probe
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-appearance').click();
    await page.getByTestId('btn-theme-ink').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');

    const customCss = '.ub-card { outline: 1px dashed rgba(217, 98, 75, 0.35); }';
    await page.getByTestId('input-custom-css').fill(customCss);
    await expect
      .poll(() => page.locator('#unbound-user-custom-css').textContent())
      .toBe(customCss);

    await page.getByTestId('settings-diagnostics').click();
    await page.getByTestId('btn-run-storage-probe').click();
    await expect(page.getByTestId('storage-probe-result')).toContainText('全部通过');

    // 2. Reload and confirm theme + custom CSS persisted in IndexedDB StoragePort
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await expect
      .poll(() => page.locator('#unbound-user-custom-css').textContent())
      .toBe(customCss);

    // Diagnostics still use a real incremental SSE stream, isolated from saved stories.
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-diagnostics').click();
    await page.getByTestId('btn-trigger-offline-sse').click();
    await expect(page.getByTestId('diagnostic-status')).toContainText('流式演示完成');
    await expect(page.getByTestId('diagnostic-prose')).toContainText('「未完」的流式通道已经打通');
    await expect(page.getByTestId('diagnostic-prose')).toContainText('不受既定结局束缚');

    // Exercise follow/read-back through the same composer and transport used for real stories.
    await page.getByTestId('settings-go-workshop-compass').click();
    await page.getByTestId('route-add').click();
    await page.getByTestId('input-endpoint-url').fill('https://local-test.invalid/v1');
    await page.getByTestId('input-model-name').fill('test-sse');
    await page.getByTestId('btn-save-route').click();
    await expect(page.getByTestId('model-route-item')).toHaveCount(1);
    await page.route('**/__dev_proxy*', route=>route.continue({
      url:'http://127.0.0.1:4173/__dev_mock_sse?delayMs=55',method:'GET'
    }));
    await page.getByTestId('tab-theater').click();
    await expect(page.getByTestId('btn-trigger-offline-sse')).toHaveCount(0);
    const stage=page.getByTestId('theater-stage');
    const turns=page.getByTestId('theater-turn');
    await expect(turns).toHaveCount(0);
    const act=async(text:string)=>{
      const n=await turns.count();
      await page.getByTestId('input-theater-action').fill(text);
      await page.getByTestId('btn-send-action').click();
      await expect(turns).toHaveCount(n+2);
      await expect(page.getByTestId('btn-abort-stream')).toHaveCount(0);
      await expect(turns.last()).toContainText('不受既定结局束缚');
    };
    await act('我轻轻打开那本书。\n'.repeat(40));
    expect(await stage.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeGreaterThan(80);
    await stage.evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll'));});
    await expect(page.getByTestId('theater-status')).toContainText('回看保护中');
    await act('翻向下一页。');
    expect(await stage.evaluate(el=>el.scrollTop)).toBe(0);
    await page.getByTestId('btn-to-bottom').click();
    await expect.poll(()=>stage.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(2);
    expect(errors).toEqual([]);
  });
});
