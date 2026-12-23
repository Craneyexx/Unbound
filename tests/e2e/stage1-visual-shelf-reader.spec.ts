import { expect, test } from '@playwright/test';

test.describe('Stage 1 — Unified Shell, Deduplicated Bookshelf & Independent Reader Typography', () => {
  test('enforces single header without duplicate icons, strict book deduplication, ledger toggle, overflow menu & independent 4-paper reader themes', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    // 1. Desktop Wide Viewport (1280x800): left rail navigation, zero mobile bottom tabbar, single brand mark
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    await expect(page.locator('.ub-sidebar')).toBeVisible();
    await expect(page.locator('.ub-topbar')).toHaveCount(0);
    await expect(page.locator('.ub-brand-mark')).toHaveCount(1);

    // Import 2 TXT books -> verify strict deduplication (exactly 2 book-cards total: 1 hero + 1 in rest)
    await page.getByTestId('input-import-book').setInputFiles([
      {
        name: '山海旧卷.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 寒鸦渡\n\n秋风掠过石桥，檐下纸灯轻轻摇晃，提灯人驻足片刻。',
          'utf8',
        ),
      },
      {
        name: '沧浪笔谈.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(
          '第一章 观雨录\n\n细雨初歇，墨迹未干，庭前竹影斜斜落在石阶上。',
          'utf8',
        ),
      },
    ]);

    await expect(page.getByTestId('book-card')).toHaveCount(2);
    await expect(page.getByTestId('hero-book-card')).toHaveCount(1);
    // Zero naked "移除" button on bookshelf rows
    await expect(page.getByRole('button', { name: '移除', exact: true })).toHaveCount(0);

    // Expand Reading Time Ledger
    await page.getByTestId('reading-time-badge').click();
    await expect(page.getByTestId('reading-ledger-panel')).toBeVisible();

    // Open overflow menu -> inspect Book Details modal -> close
    await page.locator('[data-testid^="btn-book-more-"]').first().click();
    await expect(page.getByTestId('book-more-menu')).toBeVisible();
    await page.getByTestId('menu-book-details').click();
    await expect(page.getByRole('dialog', { name: '书籍详情' })).toBeVisible();
    await page.getByRole('button', { name: '关闭', exact: true }).click();

    // 2. Mobile Narrow Viewport (390x844): no desktop sidebar, single bookshelf header, single brand mark, zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.ub-sidebar')).toHaveCount(0);
    await expect(page.locator('.ub-brand-mark')).toHaveCount(1);
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(mobileOverflow).toBe(true);

    // Confirm App theme is `paper` (柔雾) before entering Reader
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // 3. Enter Reader -> open Typography Sheet -> switch to independent Night paper theme -> tweak font/line/margin -> verify WYSIWYG preview
    await page.getByTestId('btn-hero-open-book').click();
    await expect(page.getByTestId('txt-reader-content')).toBeVisible();
    // Guard: chapter title rendered once in <h2>, not duplicated as first <p>
    const chHeadingOccurrences = await page.locator('.ub-receipt-chapter p', { hasText: '第一章' }).count();
    expect(chHeadingOccurrences).toBe(0);

    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-open-typography').click();
    await expect(page.getByTestId('reader-typography-sheet')).toBeVisible();
    const previewBox = await page.getByTestId('reader-typography-preview').boundingBox();
    expect(previewBox?.height ?? 0).toBeGreaterThanOrEqual(120);

    // Switch independent reading paper themes: parchment -> sage -> night
    await page.getByTestId('reader-paper-theme-parchment').click();
    await expect(page.getByTestId('book-reader-view')).toHaveAttribute(
      'data-reader-theme',
      'parchment',
    );
    await page.getByTestId('reader-paper-theme-sage').click();
    await expect(page.getByTestId('book-reader-view')).toHaveAttribute('data-reader-theme', 'sage');
    await page.getByTestId('reader-paper-theme-night').click();
    await expect(page.getByTestId('book-reader-view')).toHaveAttribute(
      'data-reader-theme',
      'night',
    );

    // Adjust font size & verify preview reflects live change, then restore default typography (keeps night theme!)
    await page.getByTestId('btn-reader-font-inc').click();
    await expect(page.getByTestId('reader-fontsize-val')).toContainText('19px');
    await page.getByTestId('btn-restore-reader-typography').click();
    await expect(page.getByTestId('reader-fontsize-val')).toContainText('18px');
    await expect(page.getByTestId('book-reader-view')).toHaveAttribute(
      'data-reader-theme',
      'night',
    );

    await page.getByTestId('btn-close-typography-sheet').click();

    // 4. Open dedicated TXT Encoding sheet (independent from Fonts!)
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-open-encoding').click();
    await expect(page.getByTestId('txt-encoding-sheet')).toBeVisible();
    await expect(page.getByTestId('txt-encoding-preview')).toContainText('第一章');
    await page.getByTestId('encoding-opt-utf-8').click();
    await expect(page.getByTestId('txt-encoding-notice')).toContainText('utf-8');
    await page.getByTestId('btn-close-encoding-sheet').click();

    // 5. Return to Bookshelf -> App theme must remain untouched (`paper`), completely isolated from Reader `night` theme!
    await page.getByLabel('返回书架').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await expect(page.getByTestId('book-card')).toHaveCount(2);

    // Verify safe deletion via overflow menu + confirmation modal
    await page.locator('[data-testid^="btn-book-more-"]').last().click();
    await page.getByTestId('menu-book-remove').click();
    await page.getByTestId('btn-confirm-remove-book').click();
    await expect(page.getByTestId('book-card')).toHaveCount(1);

    expect(errors).toEqual([]);
  });
});
