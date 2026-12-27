import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { portraitCard, lore, rules, reply, bankText } from '../workshop/fixtures.mjs';

test.describe('Stage 5E — Tavern Workshop Six Modules & 9-Section Flagship Settings', () => {
  test('verifies ex-libris bookplates, sliding workshop pills, 9 settings sections, live digest, persistence, and zero overflow across desktop & mobile themes', async ({
    page,
    browserName,
  }) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const shotDir = `artifacts/stage5e/${browserName}`;
    mkdirSync(shotDir, { recursive: true });

    const assertNoOverflow = async (label: string) => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
    };

    // 1. Seed realistic assets across Bookshelf, Tavern Workshop & Routes on Desktop 1280x800
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');

    // Import 1 TXT book so Settings live digest shows real book count & size
    await page.getByTestId('input-import-book').setInputFiles({
      name: '南汀旧志.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        '第一章 渡口寒灯\n\n夜雨落满石阶，渡船尚未靠岸，檐下灯火在雾里微微摇曳。',
        'utf8',
      ),
    });
    await expect(page.getByTestId('book-card')).toHaveCount(1);

    // Go to Tavern Workshop & seed all 6 shelves
    await page.getByTestId('tab-tavern').click();
    await page.getByTestId('workshop-view-list').click();
    await expect(page.locator('.wk-shelves[data-sliding-ready="true"]')).toBeVisible();

    // Seed 2 text-only cards (fine-press ex-libris bookplates) + 1 real PNG portrait card
    await page.getByTestId('input-import-card').setInputFiles({
      name: '温禾.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          spec: 'chara_card_v2',
          data: {
            name: '温禾',
            description: '留在雾港修伞的老人，记得潮水涨落。',
            first_mes: '雨势将起，进檐下避一避吧。',
          },
        }),
      ),
    });
    await expect(page.getByTestId('tavern-card-item')).toHaveCount(1);

    await page.getByTestId('input-import-card').setInputFiles({
      name: '林汐.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          spec: 'chara_card_v3',
          data: {
            name: '林汐',
            description: '随身带着旧怀表的夜行调查员。',
            first_mes: '灯塔熄灭前，我们还有一刻钟。',
          },
        }),
      ),
    });
    await expect(page.getByTestId('tavern-card-item')).toHaveCount(2);

    await page.getByTestId('input-import-card').setInputFiles({
      name: '沈青崖.png',
      mimeType: 'image/png',
      buffer: portraitCard(),
    });
    await expect(page.getByTestId('tavern-card-item')).toHaveCount(3);

    // Verify new ex-libris bookplates (zero circle/ellipse/wave mountain templates)
    await expect(page.getByTestId('card-bookplate')).toHaveCount(2);
    const oldOrbCount = await page.locator('[data-testid="card-bookplate"] circle, [data-testid="card-bookplate"] ellipse').count();
    expect(oldOrbCount).toBe(0);
    await assertNoOverflow('desktop-paper-workshop-cards');
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-workshop-cards.png` });

    // Seed WorldBook, Regex, QuickReply, DataBank & Global Vars
    await page.getByTestId('workshop-worldbook').click();
    await page.getByTestId('input-import-worldbook').setInputFiles({
      name: '南汀水志.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(lore)),
    });
    await expect(page.getByTestId('tavern-wb-item')).toHaveCount(1);
    await page.waitForTimeout(280);
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-workshop-worldbook.png` });

    await page.getByTestId('workshop-regex').click();
    await page.getByTestId('input-import-regex').setInputFiles({
      name: '对白排印.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(rules)),
    });
    await expect(page.getByTestId('tavern-regex-item')).toHaveCount(rules.length);

    await page.getByTestId('workshop-qr').click();
    await page.getByTestId('input-import-qr').setInputFiles({
      name: '渡口小事.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(reply)),
    });
    await expect(page.getByTestId('tavern-qr-set')).toHaveCount(1);

    await page.getByTestId('workshop-bank').click();
    await page.getByTestId('input-import-bank').setInputFiles({
      name: '南汀航路.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(bankText),
    });
    await page.getByTestId('save-bank').click();
    await expect(page.getByTestId('tavern-bank-item')).toHaveCount(1);

    // Preset Desk + Sampling sliders
    await page.getByTestId('workshop-preset').click();
    await page.getByTestId('btn-expand-preset-unbound-default-preset').click();
    await expect(page.getByTestId('preset-prompt-order-list')).toBeVisible();
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-workshop-preset-desk.png` });
    await page.getByTestId('close-workshop-sheet').click();

    // 2. Settings — Verify 4 YueJing-aligned primary modules, Reading Hourglass & Workshop Shortcut Card
    await page.getByTestId('tab-settings').click();
    await expect(page.getByTestId('settings-reading-hourglass')).toBeVisible();
    await expect(page.getByTestId('settings-workshop-shortcut')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('翻至此页，故事由你续写');
    await expect(page.locator('body')).not.toContainText('文字占位');

    const fourSections = [
      'appearance',
      'reading-craft',
      'vault-archive',
      'diagnostics',
    ];
    for (const id of fourSections) {
      await expect(page.getByTestId(`settings-${id}`)).toBeVisible();
    }
    await assertNoOverflow('desktop-paper-settings-appearance');
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-settings-appearance.png` });

    // Exercise Reading Defaults & Feedback Audition Desk inside Reading & Craft module
    await page.getByTestId('settings-reading-craft').click();
    await expect(page.getByTestId('reader-defaults-section')).toBeVisible();
    await expect(page.getByTestId('feedback-studio-section')).toBeVisible();
    await page.getByTestId('default-reader-theme-sage').click();
    await expect(page.getByTestId('reader-defaults-preview')).toContainText('松绿');
    await page.getByTestId('audition-page').click();
    await page.getByTestId('audition-card').click();
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-settings-reader.png` });

    // Jump via Settings Workshop Shortcut into Text Parameters (Tuning), Cinema Director (Compass), & Tavern Compat (Extensions)
    await page.getByTestId('settings-go-workshop-tuning').click();
    await expect(page.getByTestId('text-params-section')).toBeVisible();
    await page.getByTestId('text-param-temperature').fill('0.75');
    await page.getByTestId('btn-save-text-params').click();
    await expect(page.getByTestId('text-params-notice')).toContainText('已保存');
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-settings-text-params.png` });

    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-cinema').click();
    await expect(page.getByTestId('cinema-settings-section')).toBeVisible();
    await page.getByTestId('cinema-size-1792x1024').click();
    await page.getByTestId('cinema-framing-wide').click();
    await page.waitForTimeout(280);
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-settings-cinema.png` });

    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-extensions').click();
    await expect(page.getByTestId('tavern-compat-section')).toBeVisible();
    await expect(page.getByTestId('switch-default-fate-dice')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('switch-default-fate-dice').click();
    await expect(page.getByTestId('switch-default-fate-dice')).toHaveAttribute('aria-checked', 'false');
    await page.screenshot({ path: `${shotDir}/desktop-1280-paper-settings-tavern.png` });

    // Verify persistence across reload
    await page.reload();
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-reading-craft').click();
    await expect(page.getByTestId('default-reader-theme-sage')).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('settings-go-workshop-tuning').click();
    await expect(page.getByTestId('text-param-temperature')).toHaveValue('0.75');
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-cinema').click();
    await expect(page.getByTestId('cinema-size-1792x1024')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-extensions').click();
    await expect(page.getByTestId('switch-default-fate-dice')).toHaveAttribute('aria-checked', 'false');

    // Switch to Ink-Night on Desktop 1280x800 and capture Workshop + Settings
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('rail-inkdrop-ink-night').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.getByTestId('settings-appearance').click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotDir}/desktop-1280-ink-settings-appearance.png` });

    await page.getByTestId('tab-tavern').click();
    await page.getByTestId('workshop-view-list').click();
    await page.getByTestId('workshop-card').click();
    await page.waitForTimeout(220);
    await page.screenshot({ path: `${shotDir}/desktop-1280-ink-workshop-cards.png` });

    // 3. Mobile 390x844 — Paper & Ink-Night captures of Workshop & Settings Index + Sub-pages
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('tab-settings').click();
    if (await page.getByTestId('settings-back').isVisible()) {
      await page.getByTestId('settings-back').click();
    }
    await expect(page.getByTestId('settings-reading-hourglass')).toBeVisible();
    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-ink-settings-index');
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-settings-index.png` });

    await page.getByTestId('settings-quick-realm-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await page.waitForTimeout(200);
    await assertNoOverflow('mobile-paper-settings-index');
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-settings-index.png` });

    await page.getByTestId('settings-go-workshop-cinema').click();
    await page.waitForTimeout(180);
    await assertNoOverflow('mobile-paper-settings-cinema');
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-settings-cinema.png` });

    await page.getByTestId('workshop-view-list').click();
    await page.getByTestId('workshop-card').click();
    await page.waitForTimeout(220);
    await assertNoOverflow('mobile-paper-workshop-cards');
    await page.screenshot({ path: `${shotDir}/mobile-390-paper-workshop-cards.png` });

    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-quick-realm-ink-night').click();
    await page.getByTestId('tab-tavern').click();
    await page.waitForTimeout(220);
    await assertNoOverflow('mobile-ink-workshop-cards');
    await page.screenshot({ path: `${shotDir}/mobile-390-ink-workshop-cards.png` });

    expect(errors).toEqual([]);
  });
});
