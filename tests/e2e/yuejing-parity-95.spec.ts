import { expect, test } from '@playwright/test';

const SAMPLE_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test.describe('YueJing 95% Parity — Celestial Visuals, Advanced Tavern Workshop, DataBank, Hand-Fan Deck & Request Log', () => {
  test('exercises 3 palettes, Bookshelf search/wall, TXT encoding switcher, Workshop editors + Regex Tracer, Hand-Fan Deck, DataBank, Recap, Request Log & Director Retake', async ({
    page,
  }) => {
    let lastChatPrompt = '';
    let imageCallCount = 0;

    await page.route('**/__dev_proxy*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const target = reqUrl.searchParams.get('target') ?? '';
      if (target.endsWith('/chat/completions')) {
        const body = route.request().postDataJSON() as {
          messages: Array<{ role: string; content: string }>;
        };
        const text = body.messages.map((m) => m.content).join('\n');
        if (text.includes('统一幕后场记总管')) {
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream; charset=utf-8',
            body:
              `data: ${JSON.stringify({
                choices: [{ delta: { content: '{"dialogueSpeakers":{}}' }, finish_reason: null }],
              })}\n\n` + 'data: [DONE]\n\n',
          });
          return;
        }
        lastChatPrompt = text;
        const sse =
          `data: ${JSON.stringify({
            choices: [{ delta: { content: '沈青崖站在青石渡口，微微颔首：“门规不可废。”' }, finish_reason: null }],
          })}\n\n` + 'data: [DONE]\n\n';
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sse,
        });
        return;
      }
      if (target.endsWith('/images/generations')) {
        imageCallCount += 1;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [{ b64_json: SAMPLE_PNG_B64 }] }),
        });
        return;
      }
      await route.continue();
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // 1. Cycle all 3 YueJing Palettes: paper (柔雾) -> clear (清朗) -> ink-night (墨夜) -> paper
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'clear');
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await page.getByTestId('btn-quick-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');

    // 2. Bookshelf: import 2 TXT books, verify Hero Spotlight Card, Gallery/List toggle & Search, then TXT encoding switcher
    await page.setInputFiles('input[type="file"][accept*=".epub"]', [
      {
        name: '青崖剑录.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('第一章 雾锁渡口\n\n沈青崖提灯立于渡口石阶之上，雨丝斜斜掠过青石板。', 'utf8'),
      },
      {
        name: '山海余音.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('第一章 旧亭听雨\n\n细雨初歇，青石阶上残灯未熄。', 'utf8'),
      },
    ]);
    await expect(page.getByTestId('hero-book-card')).toBeVisible();
    await expect(page.locator('.ub-book-wall')).toBeVisible();
    await page.getByTestId('btn-toggle-shelf-layout').click();
    await expect(page.locator('.ub-book-list')).toBeVisible();
    await page.getByTestId('input-bookshelf-search').fill('青崖');
    await expect(page.getByTestId('book-card')).toHaveCount(1);
    await page.getByTestId('input-bookshelf-search').fill('');

    await page.getByTestId('btn-hero-open-book').click();
    await page.getByTestId('btn-toggle-reader-hud').click();
    await page.getByTestId('btn-open-encoding').click();
    await expect(page.getByTestId('txt-encoding-sheet')).toBeVisible();
    await expect(page.getByTestId('select-txt-encoding')).toBeVisible();
    await page.getByTestId('select-txt-encoding').selectOption('utf-8');
    await expect(page.getByTestId('txt-encoding-notice')).toContainText('utf-8');
    await page.getByTestId('btn-close-encoding-sheet').click();
    await page.getByLabel('返回书架').click();

    // 3. Tavern Hub: create WorldBook + add entry, add custom Regex + run live Regex Tracer
    await page.getByTestId('tab-tavern').click();
    await page.getByTestId('workshop-view-list').click();
    await page.getByTestId('workshop-worldbook').click();
    await page.getByTestId('new-worldbook').click();
    await page.getByTestId('input-new-wb-name').fill('江湖风云录');
    await page.getByTestId('btn-create-worldbook').click();
    await expect(page.getByTestId('wb-entries-editor')).toBeVisible();
    await page.getByTestId('new-entry').click();
    await page.getByTestId('input-wb-entry-keys').fill('渡口');
    await page.getByTestId('input-wb-entry-content').fill('青石渡口每逢子时起雾。');
    await page.getByTestId('btn-add-wb-entry').click();
    await expect(page.getByTestId('wb-entry-row')).toHaveCount(1);
    await page.getByTestId('close-workshop-sheet').click();
    await page.getByTestId('workshop-regex').click();
    await page.getByTestId('new-regex').click();

    await page.getByTestId('input-regex-name').fill('去标签');
    await page.getByTestId('input-regex-find').fill('/\\[系统\\]/g');
    await page.getByTestId('input-regex-replace').fill('');
    await page.getByTestId('btn-add-regex').click();
    await page.getByTestId('open-trace').click();
    await page.getByTestId('input-regex-test-sample').fill('[系统]夜雨落满窗棂');
    await page.getByTestId('btn-run-regex-trace').click();
    await expect(page.getByTestId('regex-trace-result')).toContainText('最终结果：夜雨落满窗棂');
    await expect(page.getByTestId('regex-trace-result')).toContainText('[命中] 去标签');

    // 4. Configure mock model in Settings
    await page.getByTestId('tab-settings').click();
    await page.getByTestId('settings-go-workshop-compass').click();
    await page.getByTestId('route-add').click();
    await page.getByTestId('input-endpoint-url').fill('https://mock-parity95.local/v1');
    await page.getByTestId('input-model-name').fill('parity95-model');
    await page.getByTestId('btn-save-route').click();

    // 5. Theater: set World Motif & Density, add Cast Dossier + DataBank doc, open Hand-Fan Character Deck, send turn, verify Request Log, Recap & Director Retake (1/2)
    await page.getByTestId('tab-theater').click();
    await page.getByTestId('btn-open-theater-drawer').click();
    await page.getByTestId('btn-new-session').click();
    await page.getByTestId('btn-open-theater-drawer').click();

    await page.getByTestId('drawer-tab-visual').click();
    await page.getByTestId('btn-motif-cloud').click();
    await page.getByTestId('btn-toggle-visual-details').click();
    await page.getByTestId('btn-density-relaxed').click();

    await page.getByTestId('btn-sheet-back').click();
    await page.getByTestId('drawer-tab-cast').click();
    await page.getByTestId('btn-new-cast').click();
    await page.getByTestId('input-cast-name').fill('沈青崖');
    await page.getByTestId('cast-tab-appearance').click();
    await page.getByTestId('input-cast-outfit').fill('藏青粗布长衫');
    await page.getByTestId('btn-add-cast').click();

    await page.getByTestId('btn-sheet-back').click();
    await page.getByTestId('drawer-tab-bank').click();
    await page.getByTestId('input-databank-title').fill('青崖门规');
    await page.getByTestId('input-databank-content').fill('青崖弟子不得在渡口茶楼拔剑争斗。');
    await page.getByTestId('btn-add-databank').click();
    await expect(page.getByTestId('databank-item')).toHaveCount(1);

    await page.getByRole('button', { name: '关闭' }).click();

    // Open Hand-Fan Character Deck -> call 沈青崖
    await page.getByTestId('btn-open-character-deck').click();
    await expect(page.getByTestId('character-deck-overlay')).toBeVisible();
    await page.getByTestId('btn-deck-call-speaker').click();
    await expect(page.getByTestId('character-deck-overlay')).toBeHidden();

    // Send prompt -> verify DataBank & focused speaker injected -> verify Request Log & Recap Timeline
    await page.getByTestId('input-theater-action').fill('在渡口茶楼询问门规');
    await page.getByTestId('btn-send-action').click();
    await expect(page.getByTestId('theater-stage')).toContainText('门规不可废');
    expect(lastChatPrompt).toContain('青崖门规');
    expect(lastChatPrompt).toContain('本轮指定主讲角色：沈青崖');

    // Direct shot + Retake -> produces 1/2 variant switcher!
    await page.getByTestId('btn-direct-shot').last().click();
    await page.getByTestId('btn-shoot').click();
    await expect(page.getByTestId('theater-drawer')).toBeHidden();
    await expect(page.getByTestId('turn-cinema-shot')).toBeVisible();
    await page.getByTestId('btn-retake-shot').click();
    await page.getByTestId('input-retake-note').fill('增加一点雨雾');
    await page.getByTestId('btn-shoot').click();
    await expect(page.getByTestId('theater-drawer')).toBeHidden();
    await expect(page.getByTestId('btn-shot-next')).toBeVisible();
    expect(imageCallCount).toBe(2);

    // Open Stage Menu -> check Recap Timeline, then jump to standalone Log Center
    await page.getByTestId('btn-open-theater-drawer').click();
    await page.getByTestId('drawer-tab-recap').click();
    await expect(page.getByTestId('recap-timeline-list')).toContainText('门规不可废');
    await page.getByTestId('btn-sheet-back').click();
    await expect(page.getByTestId('drawer-tab-logs')).toHaveCount(0);
    await page.getByTestId('btn-menu-open-log-center').click();
    await expect(page.getByTestId('workshop-compass-logs-host')).toBeVisible();
    if (await page.getByTestId('log-filter-narration').isVisible().catch(() => false)) {
      await page.getByTestId('log-filter-narration').click();
    }
    await expect(page.getByTestId('request-log-item')).toHaveCount(1);
  });
});
