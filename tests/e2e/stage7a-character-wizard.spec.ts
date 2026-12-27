import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const SHOT_DIR = path.resolve('artifacts/stage7a/screenshots');

async function capture(page: Page, filename: string) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  await page.screenshot({ path: path.join(SHOT_DIR, filename), animations: 'disabled' });
}

test('Stage 7A: station reuse, feature model routing, thinking effort, chapter picker, 4-step wizard, blind box & 200-empty recovery', async ({
  page,
  browserName,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  interface CapturedRequest {
    model?: string;
    reasoning_effort?: string;
    messages?: Array<{ role: string; content: string }>;
    authHeader?: string;
  }
  const capturedDeconRequests: CapturedRequest[] = [];
  const capturedChatRequests: CapturedRequest[] = [];
  let chatAttemptCount = 0;

  await page.route('**/__dev_proxy*', async (route) => {
    const raw = route.request().postData() ?? '';
    const parsed = JSON.parse(raw) as CapturedRequest;
    const authHeader = route.request().headers()['authorization'] ?? '';
    const joined = (parsed.messages ?? []).map((m) => m.content).join('\n');

    if (joined.includes('三层立体拆书')) {
      capturedDeconRequests.push({ ...parsed, authHeader });
      const deconJson = JSON.stringify({
        worldGenre: 'mysterySuspense',
        worldSummary: '灵异逐渐复苏的现代雾港都市，诡异遵循冷酷规律行事。',
        powerSystem: '普通人靠洞察规律求生，驭鬼者驾驭灵异换取力量却随时面临复苏反噬。',
        ageSuggestions: ['高中生（十七八岁）', '青年调查员（二十出头）', '老练档案员（三十上下）'],
        races: ['普通人', '微弱灵觉者'],
        origins: ['大昌市七中转学生', '老城区档案室管理员', '夜班旧书店伙计'],
        canonRoles: ['杨间', '周正'],
        realmOptions: [
          {
            id: 'realm_plain',
            name: '普通幸存者',
            cost: 0,
            summary: '尚无灵异能力，靠冷静推理避祸',
            promptRule: '不得凭空施展灵异，只能依靠规律与道具周旋。',
          },
          {
            id: 'realm_vessel',
            name: '初阶灵觉者',
            cost: 3,
            summary: '对冷意与异常脚步有微弱预感',
            promptRule: '能提前半息察觉灵异逼近，但正面抗衡仍极危险。',
          },
        ],
        keepsakes: [
          {
            id: 'decon_ks_candle',
            name: '半截红蜡烛',
            tier: 'treasured',
            cost: 3,
            description: '点燃后微弱火光能短暂隔绝一次低烈度诡异袭击。',
            promptRule: '仅余半截，燃尽即废，不可无限使用。',
          },
        ],
        exclusiveTraits: [
          {
            id: 'decon_tr_rule_eye',
            name: '规律直觉',
            tier: 'rare',
            cost: 5,
            category: '本书专属',
            summary: '遭遇诡异现象时更容易捕捉触发条件与安全盲区。',
            promptRule: '经历一次试探后能迅速梳理出灵异的杀人规律线索。',
          },
        ],
        worldBookDrafts: [
          {
            id: 'decon_wb_school',
            name: '大昌市七中异变',
            keywords: ['七中', '教学楼', '敲门声'],
            content: '深夜浓雾笼罩教学楼三层，感应灯熄灭后走廊常响起有节奏的敲门声。',
            spoilerGuard: true,
          },
          {
            id: 'decon_wb_rule',
            name: '灵异规律铁律',
            keywords: ['灵异', '规律', '厉鬼'],
            content: '诡异无法被常规物理手段消灭，唯有洞察其触发条件或以灵异对抗灵异。',
            spoilerGuard: true,
          },
        ],
      });
      await route.fulfill({
        contentType: 'text/event-stream; charset=utf-8',
        body: `data: ${JSON.stringify({ choices: [{ delta: { content: deconJson } }] })}\n\ndata: [DONE]\n\n`,
      });
      return;
    }

    if (joined.includes('开场导演')) {
      const opening =
        '雾气顺着走廊尽头的破窗漫了进来，手里那截半凉的旧账本边缘微微发潮。身旁的林素衣压低声音提醒你别盯着感应灯看，三楼尽头的敲门声恰好停在第三下。';
      await route.fulfill({
        contentType: 'text/event-stream; charset=utf-8',
        body: `data: ${JSON.stringify({ choices: [{ delta: { content: opening } }] })}\n\ndata: [DONE]\n\n`,
      });
      return;
    }

    chatAttemptCount += 1;
    capturedChatRequests.push({ ...parsed, authHeader });

    // Simulate first turn returning HTTP 200 empty (reasoning-only / empty prose)
    if (chatAttemptCount === 1) {
      await route.fulfill({
        contentType: 'text/event-stream; charset=utf-8',
        body: `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '正在推演走廊规律' } }] })}\n\ndata: [DONE]\n\n`,
      });
      return;
    }

    // Strict proxy check: first non-system message MUST be user, and no consecutive user turns
    const nonSystem = (parsed.messages ?? []).filter((m) => m.role !== 'system');
    if (nonSystem[0]?.role !== 'user') {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'first message must be user' } }),
      });
      return;
    }
    for (let i = 1; i < nonSystem.length; i += 1) {
      if (nonSystem[i].role === nonSystem[i - 1].role) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'roles must alternate' } }),
        });
        return;
      }
    }

    const reply =
      '沈惊蛰侧耳辨认走廊里的回声，指尖迅速按住怀中物件。林素衣顺势退后半步，挡住了从门缝溢出的潮冷白雾。';
    await route.fulfill({
      contentType: 'text/event-stream; charset=utf-8',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\ndata: [DONE]\n\n`,
    });
  });

  const by = (id: string) => page.getByTestId(id);

  // 1. Mobile 390x844 primary viewpoint: test station reuse + thinking effort + feature model routing
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  await by('tab-settings').click();
  await by('settings-go-workshop-compass').click();
  await by('route-add').click();
  await by('input-route-label').fill('主力正文');
  await by('input-endpoint-url').fill('https://stage7a-mock.invalid/v1');
  await page.getByLabel('独立密钥').fill('sk-stage7a-station-secret');
  await by('input-model-name').fill('stage7a-main-model');
  await by('route-reasoning-effort').selectOption('high');
  await by('btn-save-route').click();
  await expect(by('model-route-item')).toHaveCount(1);

  // One-click "同站加模型" clones endpoint & vaulted key without retyping!
  await by('route-clone-site').first().click();
  await expect(by('input-endpoint-url')).toHaveValue('https://stage7a-mock.invalid/v1');
  await by('input-route-label').fill('拆书快模型');
  await by('input-model-name').fill('stage7a-fast-model');
  await by('route-reasoning-effort').selectOption('none');
  await by('btn-save-route').click();
  await expect(by('model-route-item')).toHaveCount(2);

  // Assign feature model classification: Deconstruction -> 拆书快模型
  await expect(by('feature-model-routing-card')).toBeVisible();
  const fastOptionVal = await by('feature-route-deconstruction')
    .locator('option', { hasText: '拆书快模型' })
    .getAttribute('value');
  expect(fastOptionVal).toBeTruthy();
  await by('feature-route-deconstruction').selectOption(fastOptionVal!);

  if (browserName === 'chromium') {
    await capture(page, '00-mobile-390-paper-model-routes.png');
  }

  // 2. Import 3-chapter 《神秘复苏》 so we can verify chapter entry-point defaults to Chapter 1
  await by('tab-bookshelf').click();
  const sampleNovel = [
    '第1章 雾港敲门声',
    '',
    '深夜的大昌市笼罩在一层挥之不去的灰白浓雾之中。七中教学楼三层的走廊感应灯闪烁了三下，随即彻底熄灭。',
    '杨间握紧了手里微微发烫的旧手机，耳畔却隐约响起了一阵极有节奏的叩门声——咚，咚，咚。',
    '',
    '第2章 黑板上的三句话',
    '',
    '国际刑警周正走上讲台，粉笔在黑板上留下深深的刻痕：鬼无法被杀死，能对付鬼的只有鬼，洞察鬼的规律。',
    '',
    '第3章 鬼域',
    '',
    '教室外原本漆黑的夜色突然泛起诡异的暗红，所有的窗玻璃同时凝结出一层冰冷白霜。',
  ].join('\n');
  await by('input-import-book').setInputFiles({
    name: '神秘复苏.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(sampleNovel, 'utf8'),
  });
  await expect(page.getByText('神秘复苏').first()).toBeVisible({ timeout: 10000 });

  // 3. Open Theater Lobby -> Start 4-step wizard
  await by('tab-theater').click();
  if (!(await by('theater-lobby').isVisible())) {
    await by('btn-theater-back-lobby').click();
  }
  await expect(by('theater-lobby')).toBeVisible();
  await by('btn-lobby-start-book').click();

  await expect(by('story-launch-wizard')).toBeVisible();
  await expect(by('mobile-floating-dock')).toHaveAttribute('data-dock-hidden', 'true');

  // Verify deconstruction model strip clearly displays assigned model & thinking effort
  await expect(by('wizard-decon-model-strip')).toContainText('拆书快模型');
  await expect(by('wizard-decon-model-strip')).toContainText('Thinking: None');

  // Verify chapter entry-point defaults to Chapter 1, NOT Chapter 3, and supports custom selection
  await expect(by('wizard-entry-start')).toHaveClass(/is-active/);
  await expect(by('story-launch-wizard')).toContainText('第1章 雾港敲门声');
  await by('wizard-entry-custom').click();
  await by('wizard-entry-chapter-select').selectOption('1');
  await expect(by('story-launch-wizard')).toContainText('第2章 黑板上的三句话');
  await by('wizard-entry-start').click();

  // Step 1: AI Deconstruction uses assigned fast model + cloned vaulted key + reasoning_effort: 'none'
  await by('wizard-btn-deconstruct').click();
  await expect(by('wizard-intel-summary')).toContainText('灵异逐渐复苏的现代雾港都市', {
    timeout: 10000,
  });
  expect(capturedDeconRequests).toHaveLength(1);
  expect(capturedDeconRequests[0].model).toBe('stage7a-fast-model');
  expect(capturedDeconRequests[0].reasoning_effort).toBe('none');
  expect(capturedDeconRequests[0].authHeader).toBe('Bearer sk-stage7a-station-secret');

  await by('wizard-btn-export-worldbook').click();
  await expect(by('wizard-worldbook-notice')).toContainText('拆书世界书');

  await by('wizard-input-rolename').fill('沈惊蛰');
  await by('wizard-input-appearance').fill('青衫旧伞，眉眼冷淡');
  await by('wizard-btn-save-template').click();
  await expect(by('wizard-template-notice')).toContainText('沈惊蛰');

  // Zero horizontal overflow on 390x844 (both page and inside Step 1 inputs)
  const step1Overflow = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    const card = document.querySelector('.wiz-card');
    const cardOverflow = card ? card.scrollWidth > card.clientWidth + 1 : false;
    return docOverflow || cardOverflow;
  });
  expect(step1Overflow).toBe(false);

  if (browserName === 'chromium') {
    await capture(page, '01-mobile-390-paper-step1.png');
    await page.evaluate(() => {
      const body = document.querySelector('.wiz-body');
      if (body) body.scrollTop = 0;
    });
    await capture(page, '01a-mobile-390-paper-step1-hero.png');
  }

  // Step 2: Continuous Numeric Personality Sliders (-100..+100)
  await by('wizard-btn-next').click();
  await expect(by('wizard-pane-step2')).toBeVisible();
  await by('compass-slider-speechTone').fill('85');
  await expect(by('compass-value-speechTone')).toContainText('嘴欠逗趣 +85');
  await by('compass-slider-conflictMethod').fill('-45');
  await expect(by('compass-value-conflictMethod')).toContainText('圆融周旋 -45');
  await by('wizard-input-bias').fill('护短且极记仇');
  await by('wizard-input-catchphrase').fill('遇事不决先算账');

  if (browserName === 'chromium') {
    await capture(page, '02-mobile-390-paper-step2.png');
  }

  // Step 3: Race, Origin, Realm & Companion
  await by('wizard-btn-next').click();
  await expect(by('wizard-pane-step3')).toBeVisible();
  await page.getByRole('button', { name: '微弱灵觉者' }).click();
  await page.getByRole('button', { name: '老城区档案室管理员' }).click();
  await by('wizard-realm-realm_vessel').click();
  await by('wizard-toggle-companion').click();
  await by('wizard-companion-name').fill('林素衣');

  if (browserName === 'chromium') {
    await capture(page, '03-mobile-390-paper-step3.png');
  }

  // Step 4: Difficulty Ledger, 6-axis Radar, Single-Roll Blind Box & Stream Opening
  await by('wizard-btn-next').click();
  await expect(by('wizard-pane-step4')).toBeVisible();

  await by('wizard-difficulty-breeze').click();
  await by('wizard-ledger-pill').click();
  await expect(by('wizard-ledger-receipt')).toBeVisible();
  await expect(by('wizard-ledger-receipt')).toContainText('52 点');
  await by('wizard-ledger-pill').click();

  await expect(by('wizard-attribute-radar')).toBeVisible();
  await by('wizard-btn-roll-attrs').click();
  await page.waitForTimeout(420);

  if (browserName === 'chromium') {
    await capture(page, '04-mobile-390-paper-step4.png');
  }

  // Single-roll Trait Blind Box ("抽一次给一个") with 0.55s 3D card flip
  await by('wizard-tab-traits').click();
  await by('wizard-btn-roll-trait').click();
  const traitStage = by('blindbox-trait-stage');
  await expect(traitStage).toBeVisible();
  await expect(traitStage).toHaveAttribute('data-flip-state', 'revealed', { timeout: 4000 });
  if (browserName === 'chromium') {
    await traitStage.scrollIntoViewIfNeeded();
    await capture(page, '05-mobile-390-paper-blindbox-flip.png');
  }
  await by('btn-accept-rolled-trait').click();
  await expect(by('wizard-equipped-traits')).toBeVisible();

  // Single-roll Keepsake Blind Box
  await by('wizard-tab-keepsakes').click();
  await by('wizard-btn-roll-keepsake').click();
  const ksStage = by('blindbox-keepsake-stage');
  await expect(ksStage).toBeVisible();
  await expect(ksStage).toHaveAttribute('data-flip-state', 'revealed', { timeout: 4000 });
  await by('btn-accept-rolled-keepsake').click();
  await expect(by('wizard-equipped-keepsakes')).toBeVisible();

  // Verify 3-tab Step 4 (no standalone opening tab) + AI opening toggle beside launch defaults ON
  await expect(by('wizard-tab-opening')).toHaveCount(0);
  await expect(by('wizard-toggle-ai-opening').locator('input')).toBeChecked();

  // Launch Story -> streams AI Act 1 directly on the Theater stage!
  await by('wizard-btn-launch').click();
  await expect(by('story-launch-wizard')).toHaveCount(0);
  await expect(by('theater-stage')).toContainText('敲门声恰好停在第三下', {
    timeout: 15000,
  });

  // Verify 3D Fate Dice is DEFAULT ON
  await expect(by('btn-open-fate-dice')).toBeVisible();

  // 4. Send turn -> First attempt returns HTTP 200 reasoning-only empty -> Resend MUST succeed without HTTP 400!
  await by('input-theater-action').fill('我顺着走廊浓雾朝三楼铁门试探走去。');
  await by('btn-send-action').click();
  if (await by('btn-dice-close').isVisible()) {
    await by('btn-dice-close').click();
  }
  await expect(page.getByText(/仅输出了思考过程但正文为空/)).toBeVisible({ timeout: 10000 });

  // Now send follow-up text -> strict mock rejects any HTTP 400 alternation bug!
  await by('input-theater-action').fill('继续');
  await by('btn-send-action').click();
  await expect(by('theater-stage')).toContainText('沈惊蛰侧耳辨认走廊里的回声', {
    timeout: 15000,
  });

  if (await by('btn-dice-close').isVisible()) {
    await by('btn-dice-close').click();
  }

  expect(capturedChatRequests.length).toBeGreaterThanOrEqual(2);
  const firstChatJoined = (capturedChatRequests[0].messages ?? []).map((m) => m.content).join('\n');
  expect(firstChatJoined).toContain('命运因果单次合并判定');
  const lastChat = capturedChatRequests[capturedChatRequests.length - 1];
  expect(lastChat.model).toBe('stage7a-main-model');
  expect(lastChat.reasoning_effort).toBe('high');
  const joinedChat = (lastChat.messages ?? []).map((m) => m.content).join('\n');
  expect(joinedChat).toContain('【主角人物档案】');
  expect(joinedChat).toContain('沈惊蛰');
  expect(joinedChat).toContain('遇事不决先算账');
  expect(joinedChat).toContain('林素衣');
  expect(joinedChat).toContain('主角底牌参考');

  // 5. Verify template reuse + Ink-Night & Desktop 1280x800 visual audit captures
  await by('btn-theater-back-lobby').click();
  await by('btn-lobby-start-book').click();
  await expect(by('story-launch-wizard')).toBeVisible();
  await by('wizard-btn-toggle-templates').click();
  await expect(by('wizard-template-item')).toHaveCount(1);
  await by('wizard-btn-apply-template').click();
  await expect(by('wizard-input-rolename')).toHaveValue('沈惊蛰');

  if (browserName === 'chromium') {
    await by('wizard-btn-close').click();
    await by('tab-settings').click();
    await by('settings-appearance').click();
    await by('btn-theme-ink').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await by('tab-theater').click();
    await by('btn-lobby-start-book').click();
    await expect(by('story-launch-wizard')).toBeVisible();
    await by('wizard-btn-toggle-templates').click();
    await by('wizard-btn-apply-template').click();
    await capture(page, '06-mobile-390-ink-step1.png');

    await by('wizard-step-4').click();
    await expect(by('wizard-pane-step4')).toBeVisible();
    await by('wizard-difficulty-breeze').click();
    await capture(page, '07-mobile-390-ink-step4.png');

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(200);
    await capture(page, '08-desktop-1280-ink-step4.png');

    await by('wizard-btn-close').click();
    await by('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await by('btn-lobby-start-book').click();
    await by('wizard-btn-toggle-templates').click();
    await by('wizard-btn-apply-template').click();
    await by('wizard-step-4').click();
    await by('wizard-difficulty-breeze').click();
    await page.waitForTimeout(200);
    await capture(page, '09-desktop-1280-paper-step4.png');
  }

  expect(errors).toEqual([]);
});
