import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR = path.resolve('artifacts/stage7d/screenshots');

async function capture(page: Page, filename: string) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  await page.screenshot({ path: path.join(SHOT_DIR, filename), animations: 'disabled' });
}

async function setTheme(page: Page, preset: 'paper' | 'ink-night') {
  await clickMainTab(page, 'tab-settings');
  const label = preset === 'ink-night' ? /墨夜/ : /柔雾/;
  const btn = page.getByRole('button', { name: label }).first();
  await btn.waitFor({ state: 'visible', timeout: 8000 });
  await btn.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', preset);
}

test('Stage 7D: continuity contradiction guard, canon timeline sandbox, and refined thought/inner-monologue stream', async ({
  page,
  browserName,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  const chatBodies: Array<Record<string, unknown>> = [];
  const chroniclerBodies: Array<Record<string, unknown>> = [];

  await page.route('**/__dev_proxy*', async (route) => {
    const reqUrl = new URL(route.request().url());
    const target = reqUrl.searchParams.get('target') ?? '';
    const rawBody = route.request().postData() ?? '';

    if (target.includes('/chat/completions')) {
      let parsedBody: Record<string, unknown> = {};
      try {
        parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        parsedBody = {};
      }

      const isUnifiedChronicler = rawBody.includes('统一幕后场记总管');
      if (rawBody.includes('AI 剧情场记与连续性核查器') || isUnifiedChronicler) {
        chroniclerBodies.push(parsedBody);
        // Extract existing locked fact ID & canon event ID from chronicler user message JSON
        const msgs = Array.isArray(parsedBody.messages)
          ? (parsedBody.messages as Array<{ content?: string }>)
          : [];
        const userPayload = msgs[1]?.content ?? rawBody;
        const factIdMatch = userPayload.match(/"(?:existingFactId|id)":"(cf_[^"]+)"/);
        const eventIdMatch = userPayload.match(/"(?:eventId|id)":"(ce_[^"]+)"/);
        const chroniclePayload = {
          stateAnchor: {
            currentTime: '四更细雨渐歇',
            currentLocation: 'AI想覆盖的城门官道',
            presentCharacters: ['林晚', '沈青'],
            keyItems: ['染血密笺', '茶杯'],
          },
          continuityFacts: [
            {
              kind: 'characterBelief',
              subject: '林晚知情',
              detail: '已经察觉桌案后的异响来源',
              evidence: '林晚抬眸看向窗外雨幕。',
            },
          ],
          semanticConflicts: factIdMatch
            ? [
                {
                  existingFactId: factIdMatch[1],
                  candidateDetail: '那面铜镜完好无损地挂在墙上',
                  reason: 'AI 场记检测到与已锁定“青铜古镜彻底碎裂”语义冲突',
                  evidence: '那面铜镜完好无损地挂在墙上。',
                },
              ]
            : [],
          canonUpdates: {
            alteredCauses: ['林晚已当场警觉茶楼埋伏'],
            eventTransitions: eventIdMatch
              ? [{ eventId: eventIdMatch[1], status: 'averted', note: 'AI场记确认前提已破' }]
              : [],
            offstageUpdates: [
              {
                actorName: '陈掌柜',
                goal: '三更前把假账本送出城',
                progress: '快马已被拦在城南门',
                revealThrough: '茶楼跑堂的醉话',
                resolved: false,
              },
            ],
            horizonSignal: 'advance',
          },
        };
        const chroniclerJson = JSON.stringify(
          isUnifiedChronicler ? { chronicle: chroniclePayload } : chroniclePayload,
        );
        const sse =
          `data: ${JSON.stringify({ choices: [{ delta: { content: chroniclerJson }, finish_reason: null }] })}\n\n` +
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n` +
          `data: [DONE]\n\n`;
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sse,
        });
        return;
      }

      chatBodies.push(parsedBody);

      // Main AI outputs ONLY clean prose + thinking — NO `<UB_MEMORY_V1>` required!
      const chunks = [
        { choices: [{ delta: { reasoning_content: '先核对防吃书红线与原著偏离因果。' }, finish_reason: null }] },
        { choices: [{ delta: { content: '<thought_pr' }, finish_reason: null }] },
        { choices: [{ delta: { content: 'ocess>林晚察觉到桌案后的异响，暗中戒备。</thought_process>' }, finish_reason: null }] },
        {
          choices: [
            {
              delta: {
                content:
                  '林晚抬眸看向窗外雨幕，<thought>这人果然早有防备，不可掉以轻心</thought>轻声道：“茶楼壁上还挂着那面铜镜呢。”\n\n那面铜镜完好无损地挂在墙上。',
              },
              finish_reason: null,
            },
          ],
        },
        { choices: [{ delta: {}, finish_reason: 'stop' }] },
      ];
      const sse = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sse,
      });
      return;
    }

    await route.abort();
  });

  // 1. Mobile 390x844 first-class viewport
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // 2. Configure Main Chat route + Dedicated Summary route via Settings -> Workshop Compass
  await clickMainTab(page, 'tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await expect(page.getByTestId('workshop-compass-studio')).toBeVisible();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-route-label').fill('7D 主力叙事模型');
  await page.getByTestId('input-endpoint-url').fill('https://mock-7d-main.unbound.test/v1');
  await page.getByTestId('input-model-name').fill('gpt-4o-main');
  await page.getByTestId('btn-save-route').click();

  await page.getByTestId('route-add').click();
  await page.getByTestId('input-route-label').fill('7D 摘要场记模型');
  await page.getByTestId('input-endpoint-url').fill('https://mock-7d-summary.unbound.test/v1');
  await page.getByTestId('input-model-name').fill('gpt-4o-mini-summary');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByTestId('model-route-item')).toHaveCount(2);

  // Bind dedicated summary route + enable automatic AI Story Chronicler
  const summarySelect = page.getByTestId('feature-route-summary');
  const summaryOptionValue = await summarySelect
    .locator('option', { hasText: '7D 摘要场记模型' })
    .getAttribute('value');
  expect(summaryOptionValue).toBeTruthy();
  await summarySelect.selectOption(summaryOptionValue!);
  await page.getByTestId('assistance-chronicle').click();
  await expect(page.getByTestId('assistance-chronicle')).toHaveAttribute('aria-checked', 'true');

  // 3. Import a preset display regex script for HTML thought panels via Tavern Workshop -> List -> Regex
  await clickMainTab(page, 'tab-tavern', false, true);
  await page.getByTestId('workshop-regex').click();
  const thoughtPanelRegex = [
    {
      id: 'rx_7d_thought_panel',
      scriptName: '7D 预设思考面板',
      findRegex: '/<think>([\\s\\S]*?)<\\/think>/gi',
      replaceString:
        '<div style="font-family:serif;padding:10px;border-left:3px solid #1f6b57;"><strong>内心推演档案</strong><p>$1</p></div>',
      trimStrings: [],
      placement: [2],
      disabled: false,
      markdownOnly: true,
      promptOnly: false,
      runOnEdit: false,
      substituteRegex: 0,
      minDepth: null,
      maxDepth: null,
    },
  ];
  await page.getByTestId('input-import-regex').setInputFiles({
    name: 'thought-panel-regex.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(thoughtPanelRegex), 'utf-8'),
  });
  await expect(page.getByText('7D 预设思考面板')).toBeVisible();

  // 4. Import a 2-chapter TXT book on Bookshelf & enter Theater with canon handoff
  await clickMainTab(page, 'tab-bookshelf');
  const txtBook =
    '第一章 渡口夜雨\n\n城西旧渡口细雨连绵，茶楼二层灯火微明，林晚手握青铜古镜静候来客。\n\n' +
    '第二章 城南暗流\n\n陈掌柜在后巷雇好快马，意欲在三更鼓响前将假账本送出城门。\n';
  await page.locator('input[type="file"][accept*=".txt"]').setInputFiles({
    name: '旧港秘录.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(txtBook, 'utf-8'),
  });
  await expect(page.getByTestId('book-card').first()).toBeVisible();
  await page.getByTestId('btn-open-book').first().click();
  await page.getByTestId('btn-toggle-reader-hud').click();
  await page.getByRole('button', { name: '从此处入戏' }).click();
  await expect(page.getByTestId('input-theater-action')).toBeVisible();

  // 5. Open Continuity Ledger via Floating Bookmark Orb -> register locked fact & edit State Anchor
  await page.getByTestId('theater-floating-orb').click();
  await page.getByTestId('orb-action-continuity').click();
  await expect(page.getByTestId('continuity-ledger-sheet')).toBeVisible();
  await expect(page.getByTestId('continuity-anchor-summary')).toBeVisible();

  await page.getByTestId('btn-toggle-add-fact').click();
  await page.getByTestId('input-continuity-subject').fill('青铜古镜');
  await page.getByTestId('input-continuity-detail').fill('已在城西渡口彻底碎裂（不可逆）');
  await page.getByTestId('btn-add-continuity-fact').click();
  await expect(page.getByTestId('continuity-fact-item')).toHaveCount(1);

  await page.getByTestId('continuity-tab-anchor').click();
  await page.getByTestId('input-anchor-time').fill('三更细雨夜');
  await page.getByTestId('input-anchor-location').fill('旧港茶楼二层');
  await page.getByTestId('input-anchor-present').fill('林晚、沈青');
  await page.getByTestId('input-anchor-items').fill('染血密笺、铜钥匙');
  await page.getByTestId('btn-save-state-anchor').click();
  await expect(page.getByTestId('continuity-ledger-notice')).toContainText('人工修订项已自动保护');

  if (browserName === 'chromium') {
    await capture(page, '01-mobile-paper-continuity-anchor.png');
  }

  await page.getByTestId('btn-close-sheet').click();

  // 6. Open Canon Timeline Sandbox via Floating Bookmark Orb -> configure horizon, causes, events & offstage thread
  await page.getByTestId('theater-floating-orb').click();
  await page.getByTestId('orb-action-canon-timeline').click();
  await expect(page.getByTestId('canon-timeline-sheet')).toBeVisible();
  await expect(page.getByTestId('canon-divergence-svg-card')).toBeVisible();

  await page.getByTestId('timeline-tab-sandbox').click();
  await page.getByTestId('select-player-agency').selectOption('playerOnly');
  await page.getByTestId('select-horizon-pace').selectOption('active');
  await page.getByTestId('btn-horizon-forward').click();
  await page.getByTestId('input-altered-causes').fill('主角提前截获密笺，林晚未赴渡口死局');
  await page.getByTestId('input-divergence-level').fill('15');
  await page.getByTestId('input-forbidden-events').fill('强行复演原著渡口伏击灭门');

  if (browserName === 'chromium') {
    await capture(page, '02-mobile-paper-canon-sandbox.png');
  }

  await page.getByTestId('timeline-tab-events').click();
  await page.getByTestId('btn-add-canon-event').click();
  await page.getByTestId('input-event-chapter').fill('第三章 · 渡口易手');
  await page.getByTestId('input-event-summary').fill('青铜古镜在渡口易手');
  await page.getByTestId('event-status-averted').click();
  await page.getByTestId('input-event-note').fill('古镜已碎，前提破坏');

  await page.getByTestId('btn-add-offstage-thread').click();
  await page.getByTestId('input-thread-actor').fill('陈掌柜');
  await page.getByTestId('input-thread-goal').fill('三更前把假账本送出城');
  await page.getByTestId('input-thread-progress').fill('已雇好城南快马');
  await page.getByTestId('input-thread-reveal').fill('茶楼跑堂的醉话');

  if (browserName === 'chromium') {
    await capture(page, '03-mobile-paper-canon-events.png');
  }

  await page.getByTestId('btn-save-canon-timeline').click();
  await expect(page.getByTestId('canon-timeline-notice')).toContainText('已保存');
  await page.getByTestId('btn-close-sheet').click();

  // 7. Send action -> verify prompt includes 7D blocks, refined thought stream & inline inner thought,
  //    lazy preset thought panel, and contradiction guard interception
  await page.getByTestId('input-theater-action').fill('我推开茶楼木门，试探林晚的口风。');
  await page.getByTestId('btn-send-action').click();

  // Dismiss auto Fate Dice overlay if it popped up
  const maybeCloseDice = page.getByTestId('btn-dice-close');
  try {
    await maybeCloseDice.waitFor({ state: 'visible', timeout: 2500 });
    await maybeCloseDice.click();
  } catch {
    // Dice may be trivial calm or already dismissed
  }

  await expect(page.getByTestId('turn-thought-card')).toBeVisible({ timeout: 15_000 });

  // Verify outgoing main-AI prompt carried Continuity + CanonTimeline + Horizon, with ZERO `<UB_MEMORY_V1>` interference!
  expect(chatBodies.length).toBe(1);
  expect(chatBodies[0].model).toBe('gpt-4o-main');
  const outgoingJoined = JSON.stringify(chatBodies[0]);
  expect(outgoingJoined).toContain('已在城西渡口彻底碎裂');
  expect(outgoingJoined).toContain('主角提前截获密笺');
  expect(outgoingJoined).toContain('陈掌柜的目标是三更前把假账本送出城');
  expect(outgoingJoined).toContain('剥壳留核');
  expect(outgoingJoined).not.toContain('<UB_MEMORY_V1>');

  // Verify background AI Story Chronicler ran strictly on the dedicated `summary` model!
  await expect.poll(() => chroniclerBodies.length, { timeout: 10_000 }).toBe(1);
  expect(chroniclerBodies[0].model).toBe('gpt-4o-mini-summary');

  // Verify zero raw thought tags in prose & styled inline <thought>
  const proseBlock = page.locator('.ub-prose').last();
  await expect(proseBlock).toContainText('林晚抬眸看向窗外雨幕');
  await expect(proseBlock).not.toContainText('<thought_process>');
  await expect(proseBlock).not.toContainText('<thought>');
  await expect(page.getByTestId('inline-inner-thought')).toContainText('这人果然早有防备');

  // Thought card starts collapsed (no scroll jump); iframe NOT mounted until user expands second disclosure
  await expect(page.getByTestId('turn-thought-body')).toHaveCount(0);
  await expect(page.locator('[data-testid="sandboxed-html-card"]')).toHaveCount(0);

  await page.getByTestId('btn-toggle-thought-card').click();
  await expect(page.getByTestId('turn-thought-body')).toBeVisible();
  await expect(page.getByTestId('turn-thought-body')).toContainText('先核对防吃书红线');
  await expect(page.getByTestId('turn-thought-body')).toContainText('林晚察觉到桌案后的异响');
  // Still lazy: preset HTML panel iframe is NOT mounted yet
  await expect(page.locator('[data-testid="sandboxed-html-card"]')).toHaveCount(0);

  // Open nested preset thought panel disclosure -> mounts sandboxed HTML card lazily
  await page.getByTestId('btn-toggle-preset-thought-panel').click();
  await expect(page.locator('[data-testid="sandboxed-html-card"]')).toHaveCount(1);

  if (browserName === 'chromium') {
    await capture(page, '04-mobile-paper-stage-thought-expanded.png');
  }

  // 8. Verify Summary-AI Semantic Contradiction Guard caught alias retcon ("那面铜镜" vs locked "青铜古镜")
  //    AND respected manually locked location while updating facts & timeline!
  await page.getByTestId('theater-floating-orb').click();
  await expect(page.getByTestId('orb-action-continuity')).toContainText('1 冲突');
  await page.getByTestId('orb-action-continuity').click();
  await expect(page.getByTestId('continuity-contradiction-card')).toHaveCount(1);
  await expect(page.getByTestId('continuity-contradiction-card')).toContainText('那面铜镜完好无损地挂在墙上');

  if (browserName === 'chromium') {
    await capture(page, '05-mobile-paper-contradiction-alert.png');
  }

  await page.getByTestId('btn-resolve-keep-existing').click();
  await expect(page.getByTestId('continuity-contradiction-card')).toHaveCount(0);
  await expect(page.getByTestId('continuity-fact-item').first()).toContainText('彻底碎裂');
  // Manually locked location remained protected from AI chronicler overwrite
  await page.getByTestId('continuity-tab-anchor').click();
  await expect(page.getByTestId('input-anchor-location')).toHaveValue('旧港茶楼二层');
  await page.getByTestId('btn-close-sheet').click();

  // 9. Visual audit captures in Ink-Night (390x844) and Desktop 1280x800 (Paper + Ink-Night)
  if (browserName === 'chromium') {
    await setTheme(page, 'ink-night');
    await clickMainTab(page, 'tab-theater', true);
    await expect(page.getByTestId('turn-thought-card')).toBeVisible();
    await capture(page, '06-mobile-dark-stage-7d.png');

    await page.getByTestId('theater-floating-orb').click();
    await page.getByTestId('orb-action-canon-timeline').click();
    await expect(page.getByTestId('canon-timeline-sheet')).toBeVisible();
    await capture(page, '07-mobile-dark-canon-timeline.png');
    await page.getByTestId('btn-close-sheet').click();

    await page.setViewportSize({ width: 1280, height: 800 });
    await capture(page, '08-desktop-dark-stage-7d.png');

    await setTheme(page, 'paper');
    await clickMainTab(page, 'tab-theater', true);
    await capture(page, '09-desktop-paper-stage-7d.png');
  }

  expect(errors).toEqual([]);
});
