import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  createMeowssiahPresetFixture,
  createTwintailsPluginFixture,
} from '../fixtures/stage7eFixtures.js';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR = path.resolve('artifacts/stage7e/screenshots');

async function capture(page: Page, filename: string) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  await page.screenshot({ path: path.join(SHOT_DIR, filename), animations: 'disabled' });
}

async function assertNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
}

async function importJsonlStory(page: Page, charName: string, line: string) {
  const lobbyBtn = page.getByTestId('btn-lobby-import-jsonl');
  if (await lobbyBtn.isVisible()) {
    await lobbyBtn.click();
  } else if (!(await page.getByTestId('input-import-jsonl').isVisible())) {
    await page.getByTestId('btn-open-branches').click();
  }
  await page.getByTestId('input-import-jsonl').setInputFiles({
    name: `${charName}.jsonl`,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      [
        { character_name: charName, user_name: '我', chat_metadata: { variables: {} } },
        { name: charName, is_user: false, mes: line },
      ]
        .map((r) => JSON.stringify(r))
        .join('\n'),
    ),
  });
  await expect(page.getByTestId('theater-stage')).toContainText(line);
}

test('Stage 7E: Meowssiah preset auto-link, Twintails global plugin runtime, XiaobaiX tasks, STscript, HTML card jQuery bridge, and JSONL pre-check', async ({
  page,
  browserName,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.route('**/__dev_proxy*', async (route) => {
    const rawBody = route.request().postData() ?? '';
    if (rawBody.includes('双马尾状态检测')) {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body:
          `data: ${JSON.stringify({ choices: [{ delta: { content: '代理生成成功' } }] })}\n\n` +
          `data: [DONE]\n\n`,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body:
        `data: ${JSON.stringify({ choices: [{ delta: { content: '<details>\n<summary>背景剧情</summary>\n远处的钟声停了。\n</details>\n\n[meow_card_0]状态良好[/meow_card_0]\n\n<cat_note>夜色渐浓</cat_note>' } }] })}\n\n` +
        `data: [DONE]\n\n`,
    });
  });

  // 1. Mobile 390x844 primary viewport
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // Configure a chat model route so TavernHelper.generateRaw() can proxy cleanly without exposing any API key
  await clickMainTab(page, 'tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-route-label').fill('7E 测试模型');
  await page.getByTestId('input-endpoint-url').fill('https://mock-7e.unbound.test/v1');
  await page.getByTestId('input-model-name').fill('gpt-4o-7e');
  await page.getByTestId('btn-save-route').click();

  // 2. Import Meowssiah-2.1.9-3 preset (with a Shadow DOM floating orb script) & set as global active preset
  const meowFixture = createMeowssiahPresetFixture();
  const meowScripts = (
    (meowFixture.extensions as { tavern_helper: { scripts: Array<Record<string, unknown>> } })
      .tavern_helper.scripts
  );
  // Make the 2nd script mount a real Shadow DOM floating orb + console dialog driven by SillyTavern context & localStorage
  meowScripts[1] = {
    ...meowScripts[1],
    content: [
      String(meowScripts[1].content || ''),
      '(function(){',
      '  var ctx = window.SillyTavern && window.SillyTavern.getContext();',
      '  if (!ctx || !ctx.chatCompletionSettings || !Array.isArray(ctx.chatCompletionSettings.prompts)) return;',
      '  window.localStorage.setItem("demo_orb_seen", "1");',
      '  var host = document.createElement("demo-floating-layer");',
      '  var sr = host.attachShadow({ mode: "open" });',
      '  var ball = document.createElement("button");',
      '  ball.className = "ball";',
      '  ball.setAttribute("aria-label", "神谕悬浮球");',
      '  var pop = document.createElement("div");',
      '  pop.className = "pop";',
      '  pop.setAttribute("role", "dialog");',
      '  pop.setAttribute("aria-label", "模拟悬浮控制台");',
      '  pop.style.cssText = "position:fixed;right:16px;bottom:80px;width:280px;padding:16px;background:#fff;color:#222;border-radius:14px;display:none;box-shadow:0 12px 32px rgba(0,0,0,.28);";',
      '  pop.textContent = "已读取预设条目：" + ctx.chatCompletionSettings.prompts.length;',
      '  var closeBtn = document.createElement("button");',
      '  closeBtn.textContent = "关闭面板";',
      '  closeBtn.onclick = function(){ pop.classList.remove("is-open"); pop.style.display = "none"; };',
      '  pop.appendChild(closeBtn);',
      '  ball.onclick = function(){ pop.classList.add("is-open"); pop.style.display = "block"; };',
      '  sr.append(ball, pop);',
      '  document.body.appendChild(host);',
      '  window.CatGodOracle = {',
      '    open: function(){ pop.classList.add("is-open"); pop.style.display = "block"; },',
      '    close: function(){ pop.classList.remove("is-open"); pop.style.display = "none"; }',
      '  };',
      '})();',
    ].join('\n'),
  };
  await clickMainTab(page, 'tab-tavern', false, true);
  await page.getByTestId('workshop-preset').click();
  await page.getByTestId('input-import-preset').setInputFiles({
    name: 'Meowssiah-2.1.9-3.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(meowFixture), 'utf-8'),
  });
  const meowCard = page.getByTestId('tavern-preset-item').filter({ hasText: 'Meowssiah-2.1.9-3' });
  await expect(meowCard).toBeVisible();
  await expect(meowCard).toContainText('SPreset');
  await expect(meowCard).toContainText('正则 9');
  await expect(meowCard).toContainText('脚本 2');
  await expect(meowCard).toContainText('任务 1');
  await meowCard.locator('[data-testid^="btn-set-global-preset-"]').click();
  await expect(meowCard).toHaveAttribute('data-global-active', 'true');

  if (browserName === 'chromium') {
    await assertNoOverflow(page, 'mobile-paper-preset-meowssiah');
    await capture(page, '01-mobile-paper-presets-meowssiah.png');
  }

  // 3. Switch to Workbench -> Extensions Center -> verify ZERO hardcoded third-party brand names in generic UI
  await page.getByTestId('workshop-view-workbench').click();
  await page.getByTestId('workbench-card-extensions').click();
  // Verify zero engineering labels & zero hardcoded third-party brand names in generic UI
  const extTextBeforeImport = await page.getByTestId('workshop-extensions-center').innerText();
  for (const bannedBrand of ['双马尾', '小白X', 'LittleWhiteBox', '小猫神域', '#extensions_settings', 'sandbox 隔离']) {
    expect(extTextBeforeImport, `unexpected label "${bannedBrand}" in generic Extensions Center`).not.toContain(bannedBrand);
  }
  await expect(page.getByTestId('active-preset-linked-card')).toContainText('Meowssiah-2.1.9-3');
  await expect(page.getByTestId('active-preset-linked-card')).toContainText('内嵌正则：9 条');
  await expect(page.getByTestId('active-preset-linked-card')).toContainText('内嵌脚本：2 个');
  await expect(page.getByTestId('active-preset-linked-card')).toContainText('定时任务：1 条');

  // Verify real SillyTavern extension remote install (manifest.json + ES module JS + sibling module + CSS)
  // renders its OWN native settings UI inside #extensions_settings and persists via saveSettingsDebounced()
  await page.route('**/__dev_proxy*', async (route) => {
    const url = route.request().url();
    if (url.includes('manifest.json')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          display_name: '原生测试扩展',
          version: '1.2.3',
          js: 'dist/index.js',
          css: 'dist/index.css',
        }),
      });
      return;
    }
    if (url.includes('dist%2Findex.css') || url.includes('dist/index.css')) {
      await route.fulfill({
        status: 200,
        contentType: 'text/css',
        body: '#native_demo_ext { padding: 12px; border: 1px solid var(--SmartThemeQuoteColor); border-radius: 10px; }',
      });
      return;
    }
    if (url.includes('helper.js')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: 'export const EXT_TAG = "已连接宿主模块";',
      });
      return;
    }
    if (url.includes('dist%2Findex.js') || url.includes('dist/index.js')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: `
import { saveSettingsDebounced } from "../../../../../script.js";
import { extension_settings } from "../../../../../scripts/extensions.js";
import { EXT_TAG } from "./helper.js";
jQuery(() => {
  if (!extension_settings.native_demo) extension_settings.native_demo = { enabledFlag: false };
  const checked = extension_settings.native_demo.enabledFlag ? 'checked' : '';
  const $box = jQuery(\`<div id="native_demo_ext" class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>原生测试扩展 · \${EXT_TAG}</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <label class="checkbox_label">
        <input id="native_demo_chk" type="checkbox" \${checked} />
        <span>启用原生扩展选项</span>
      </label>
    </div>
  </div>\`);
  $box.find('#native_demo_chk').on('change', function() {
    extension_settings.native_demo.enabledFlag = Boolean(this.checked);
    saveSettingsDebounced();
  });
  jQuery('#extensions_settings').append($box);
});
`,
      });
      return;
    }
    const rawBody = route.request().postData() ?? '';
    if (rawBody.includes('双马尾状态检测')) {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body:
          `data: ${JSON.stringify({ choices: [{ delta: { content: '代理生成成功' } }] })}\n\n` +
          `data: [DONE]\n\n`,
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body:
        `data: ${JSON.stringify({ choices: [{ delta: { content: '<details>\n<summary>背景剧情</summary>\n远处的钟声停了。\n</details>\n\n[meow_card_0]状态良好[/meow_card_0]\n\n<cat_note>夜色渐浓</cat_note>' } }] })}\n\n` +
        `data: [DONE]\n\n`,
    });
  });

  await page.getByTestId('input-remote-plugin-url').fill('https://github.com/example/native-demo-ext');
  await page.getByTestId('btn-install-remote-plugin').click();

  const hostFrame = page.frameLocator('[data-testid="native-extension-host-iframe"]');
  await expect(hostFrame.locator('#native_demo_ext')).toContainText('已连接宿主模块', { timeout: 12_000 });
  await hostFrame.locator('#native_demo_chk').check();
  await expect(hostFrame.locator('#native_demo_chk')).toBeChecked();
  // Allow debounced saveExtensionSettings RPC to persist
  await page.waitForTimeout(350);

  // Import standalone Twintails script JSON as well
  await page.getByTestId('input-import-plugin').setInputFiles({
    name: 'twintails-v5.5.16.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(createTwintailsPluginFixture()), 'utf-8'),
  });
  const ttItem = page.getByTestId('installed-plugin-item').filter({ hasText: '双马尾插件' });
  await expect(ttItem).toContainText('纯全局');
  await ttItem.locator('[data-testid^="btn-plugin-settings-"]').click();
  await expect(ttItem.locator('[data-testid^="plugin-settings-drawer-"]')).toContainText('按钮：⚙ 双马尾插件');

  if (browserName === 'chromium') {
    await assertNoOverflow(page, 'mobile-paper-extensions-plugins');
    await capture(page, '02-mobile-paper-extensions-plugins.png');
  }

  // Reload and confirm the extension's OWN native checkbox state persisted!
  await page.reload();
  await clickMainTab(page, 'tab-tavern', false, true);
  await page.getByTestId('workshop-view-workbench').click();
  await page.getByTestId('workbench-card-extensions').click();
  const hostFrameReloaded = page.frameLocator('[data-testid="native-extension-host-iframe"]');
  await expect(hostFrameReloaded.locator('#native_demo_chk')).toBeChecked({ timeout: 12_000 });

  // Verify scheduled tasks tab shows preset-linked Sogon task & supports custom global task creation
  await page.getByTestId('ext-subtab-tasks').click();
  await expect(page.getByTestId('xiaobai-tasks-panel')).toBeVisible();
  const tasksText = await page.getByTestId('xiaobai-tasks-panel').innerText();
  for (const bannedBrand of ['双马尾', '小白X', 'LittleWhiteBox', '小猫神域']) {
    expect(tasksText, `unexpected brand "${bannedBrand}" in generic Tasks panel`).not.toContain(bannedBrand);
  }
  await page.getByTestId('task-scope-preset').click();
  await expect(page.getByTestId('xiaobai-task-item')).toContainText('Sogon 场景分析');
  await expect(page.getByTestId('xiaobai-task-item')).toContainText('随全局预设联动');

  if (browserName === 'chromium') {
    await assertNoOverflow(page, 'mobile-paper-xiaobai-tasks');
    await capture(page, '03-mobile-paper-xiaobai-tasks.png');
  }

  // 4. Enter Theater -> import Branch A & Branch B -> verify JSONL dependency pre-check warning
  await clickMainTab(page, 'tab-theater', false);
  await importJsonlStory(page, '甲分支', '甲分支开场正文。');
  await page.getByTestId('btn-open-branches').click();
  await page.getByTestId('input-precheck-jsonl').setInputFiles({
    name: 'missing-deps.jsonl',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(
      [
        JSON.stringify({ character_name: '未知角色卡', world_info: '缺失世界书', user_name: '我' }),
        JSON.stringify({ name: '未知角色卡', is_user: false, mes: '检查依赖' }),
      ].join('\n'),
    ),
  });
  await expect(page.getByTestId('jsonl-dependency-preview')).toContainText('[缺失] 未知角色卡');
  await expect(page.getByTestId('jsonl-dependency-preview')).toContainText('[缺失] 缺失世界书');
  await page.getByTestId('btn-close-sheet').click();

  await importJsonlStory(page, '乙分支', '乙分支开场正文。');

  // Verify dynamic script buttons strip shows BOTH standalone global plugin (⚙ 双马尾插件) AND preset-linked scripts (SPreset, 菜单)
  await expect(page.getByTestId('stage-script-btn-strip')).toBeVisible();
  await expect(page.getByTestId('stage-script-button').filter({ hasText: '⚙ 双马尾插件' })).toBeVisible();
  await expect(page.getByTestId('stage-script-button').filter({ hasText: '菜单' })).toBeVisible();

  // Trigger Twintails button -> verifies TavernHelper RPC, dynamic replaceScriptButtons, credential-free generateRaw proxy & branch isolation
  await page.getByTestId('stage-script-button').filter({ hasText: '⚙ 双马尾插件' }).click();
  await expect(
    page.getByTestId('stage-script-button').filter({ hasText: '双马尾面板' }),
  ).toBeVisible({ timeout: 12_000 });

  // Verify Branch B received tt_active & tt_gen from proxied generateRaw
  await page.getByTestId('theater-floating-orb').click();
  await page.getByTestId('orb-action-vars').click();
  await expect(page.getByTestId('stage-vars-sheet').or(page.locator('[data-testid="theater-sheet"]')).or(page.locator('.st-sheet'))).toContainText('代理生成成功');
  await page.getByTestId('btn-close-sheet').click();

  // Execute STscript command directly in composer
  await page.getByTestId('input-theater-action').fill('/setvar key=st_cmd ok | /echo 指令完成');
  await page.getByTestId('btn-send-action').click();
  await expect(page.getByTestId('theater-status')).toContainText('指令完成');

  // Verify floating bookmark toggle in Stage Visual Settings hides and restores the bookmark ear cleanly
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-visual').click();
  await page.getByTestId('btn-toggle-visual-details').click();
  await page.getByTestId('toggle-show-floating-bookmark').click();
  await page.getByTestId('btn-close-sheet').click();
  await expect(page.getByTestId('theater-floating-orb')).toHaveCount(0);
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-visual').click();
  await page.getByTestId('btn-toggle-visual-details').click();
  await page.getByTestId('toggle-show-floating-bookmark').click();
  await page.getByTestId('btn-close-sheet').click();
  await expect(page.getByTestId('theater-floating-orb')).toBeVisible();

  // Execute XiaobaiX <<taskjs>> scheduled task manually inside Theater (via Stage Drawer -> Tasks)
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-tasks').click();
  await expect(page.getByTestId('xiaobai-tasks-panel')).toBeVisible();
  await page.getByTestId('task-scope-preset').click();
  await page.getByTestId('btn-run-task-meow_sogon_task').click();
  await expect(page.getByTestId('xiaobai-task-notice')).toContainText('已触发执行');
  await page.getByTestId('btn-close-sheet').click();

  // Verify standard/imported Theater hides group-speaker-strip by default (Plan A)
  await expect(page.getByTestId('group-speaker-strip')).toHaveCount(0);

  // Send real turn -> <details><summary>背景剧情</summary> renders natively (zero raw tags) & Meowssiah HTML cards render borderlessly
  await page.getByTestId('input-theater-action').fill('向前探路');
  await page.getByTestId('btn-send-action').click();
  await expect(page.getByTestId('sandboxed-html-card').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.ub-sandbox-header')).toHaveCount(0);
  const detailsBlock = page.getByTestId('prose-details-block').first();
  await expect(detailsBlock).toBeVisible();
  await expect(detailsBlock.locator('summary')).toHaveText('背景剧情');
  await detailsBlock.locator('summary').click();
  await expect(detailsBlock).toContainText('远处的钟声停了。');
  const stageText = await page.getByTestId('theater-stage').innerText();
  expect(stageText).not.toContain('<details>');
  expect(stageText).not.toContain('</details>');

  // Verify Shadow DOM floating orb appeared over Theater & opens transparent live floating console reading preset prompts
  const floatingOrb = page.getByTestId('btn-script-floating-panel');
  await expect(floatingOrb).toBeVisible({ timeout: 10_000 });
  await floatingOrb.click();
  await expect(page.getByTestId('script-ui-modal')).toBeVisible();
  const scriptFrame = page.frameLocator('[data-testid="tavern-script-host-iframe"]');
  await expect(scriptFrame.locator('demo-floating-layer')).toContainText('已读取预设条目：54');
  await page.getByTestId('btn-close-script-modal').click();
  await expect(page.getByTestId('script-ui-modal')).toHaveCount(0);

  // Verify jQuery ($), TavernHelper & triggerSlash bridge work inside SandboxedHtmlCard
  const cardFrame = page.frameLocator('[data-testid="sandboxed-html-card"] iframe').first();
  const hasJqAndHelper = await cardFrame.locator('body').evaluate(async () => {
    const win = window as unknown as {
      $?: (sel: string) => { length: number };
      TavernHelper?: { triggerSlash?: (cmd: string) => Promise<string> };
    };
    const okJq = typeof win.$ === 'function';
    const okHelper = typeof win.TavernHelper?.triggerSlash === 'function';
    let slashOk = false;
    if (okHelper) {
      await win.TavernHelper!.triggerSlash!('/setvar key=card_jq yes');
      slashOk = true;
    }
    return { okJq, okHelper, slashOk };
  });
  expect(hasJqAndHelper).toEqual({ okJq: true, okHelper: true, slashOk: true });

  // Verify XiaobaiX taskjs + card triggerSlash wrote into Branch B local vars
  await page.getByTestId('theater-floating-orb').click();
  await page.getByTestId('orb-action-vars').click();
  await expect(page.locator('.st-sheet')).toContainText('sogon_ran');
  await expect(page.locator('.st-sheet')).toContainText('card_jq');
  await page.getByTestId('btn-close-sheet').click();

  if (browserName === 'chromium') {
    await assertNoOverflow(page, 'mobile-paper-theater-7e');
    await capture(page, '04-mobile-paper-theater-7e.png');
  }

  // Verify Branch A was NOT polluted by Branch B's plugin/task/card variable writes!
  await page.getByTestId('btn-theater-back-lobby').click();
  await page.getByTestId('theater-lobby-session-item').filter({ hasText: '甲分支' }).click();
  await page.getByTestId('theater-floating-orb').click();
  await page.getByTestId('orb-action-vars').click();
  await expect(page.locator('.st-sheet')).not.toContainText('代理生成成功');
  await expect(page.locator('.st-sheet')).not.toContainText('sogon_ran');
  await expect(page.locator('.st-sheet')).not.toContainText('card_jq');
  await page.getByTestId('btn-close-sheet').click();

  // Switch global preset back to default -> preset-linked button (菜单) detaches while global Twintails stays!
  await clickMainTab(page, 'tab-tavern', false, true);
  await page.getByTestId('workshop-preset').click();
  const defaultCard = page.getByTestId('tavern-preset-item').filter({ hasText: '未完 · 通用叙事预设' });
  await defaultCard.locator('[data-testid^="btn-set-global-preset-"]').click();
  await clickMainTab(page, 'tab-theater', false);
  if (await page.getByTestId('theater-lobby-hero').isVisible()) {
    await page.getByTestId('theater-lobby-hero').click();
  }
  await expect(page.getByTestId('stage-script-button').filter({ hasText: '⚙ 双马尾插件' })).toBeVisible();
  await expect(page.getByTestId('stage-script-button').filter({ hasText: '菜单' })).toHaveCount(0);

  // 5. Capture ALL remaining theme/viewport combinations (390x844 Ink-Night + 1280x800 Paper & Ink-Night)
  if (browserName === 'chromium') {
    // 390x844 Ink-Night (leave immersive mobile stage cleanly before tapping bottom dock)
    const backLobby = page.getByTestId('btn-theater-back-lobby');
    if (await backLobby.isVisible()) {
      await backLobby.click();
    }
    await clickMainTab(page, 'tab-settings');
    await page.getByRole('button', { name: /墨夜/ }).first().click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
    await clickMainTab(page, 'tab-tavern', false);
    await page.getByTestId('workshop-view-workbench').click();
    await page.getByTestId('workbench-card-extensions').click();
    await expect(page.getByTestId('extensions-plugins-panel')).toBeVisible();
    await assertNoOverflow(page, 'mobile-ink-extensions-plugins');
    await capture(page, '05-mobile-ink-extensions-plugins.png');

    // 1280x800 Ink-Night
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(160);
    await assertNoOverflow(page, 'desktop-ink-extensions-plugins');
    await capture(page, '06-desktop-ink-extensions-plugins.png');

    // 1280x800 Paper
    await page.getByTestId('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await page.waitForTimeout(160);
    await assertNoOverflow(page, 'desktop-paper-extensions-plugins');
    await capture(page, '07-desktop-paper-extensions-plugins.png');
  }

  expect(errors).toEqual([]);
});
