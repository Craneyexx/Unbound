import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SHOT_DIR = path.resolve('artifacts/stage6c/screenshots');

/**
 * Generates a real valid dark-noir atmospheric PNG (360x240, midnight fog & crimson lantern)
 * for verifying frameless cinema immersion in Paper & Ink-Night themes.
 */
function createDarkNoirPngBase64(): string {
  const width = 360;
  const height = 240;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 4;
      const dx = (x - width * 0.58) / width;
      const dy = (y - height * 0.42) / height;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const glow = Math.max(0, 1 - dist * 2.4);
      const mist = Math.max(0, Math.sin((x / width) * Math.PI) * (y / height) * 0.55);
      raw[idx] = Math.min(255, Math.round(10 + glow * 138 + mist * 18));
      raw[idx + 1] = Math.min(255, Math.round(16 + glow * 78 + mist * 34));
      raw[idx + 2] = Math.min(255, Math.round(22 + glow * 68 + mist * 40));
      raw[idx + 3] = 255;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

const DARK_NOIR_PNG = createDarkNoirPngBase64();

async function capture(page: Page, filename: string) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  await page.screenshot({ path: path.join(SHOT_DIR, filename), animations: 'disabled' });
}

test('Stage 6C: 3D Enter-the-Book portal, zero double-chin Dock collapse, lobby, magnetic bookmark orb, glaze 3D dice & frameless cinema', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.route('**/__dev_proxy*', async (route) => {
    const body = route.request().postDataJSON();
    if (body?.prompt) {
      await route.fulfill({
        json: { data: [{ b64_json: DARK_NOIR_PNG }] },
      });
      return;
    }

    const prose = [
      '雾港尽头的旧路灯忽明忽暗，冷雨顺着生锈铁栏往下滴落，敲在青砖上发出极轻的回响。',
      '“别碰那道门闩，”沈青崖压低声音，提灯微侧，照出铁门缝隙里渗出的潮冷雾气，“敲门声刚停，里面还有东西在听。”',
      '远处码头传来低沉的汽笛余音，整条长廊的阴影仿佛在缓慢向脚边收拢。',
    ].join('\n\n');

    await route.fulfill({
      contentType: 'text/event-stream; charset=utf-8',
      body: `data: ${JSON.stringify({ choices: [{ delta: { content: prose } }] })}\n\ndata: [DONE]\n\n`,
    });
  });

  const by = (id: string) => page.getByTestId(id);

  // 1. Mobile 390x844 primary viewpoint: add mock route & import atmospheric novel 《神秘复苏》
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  await by('tab-settings').click();
  await by('settings-go-workshop-compass').click();
  await by('route-add').click();
  await by('input-endpoint-url').fill('https://stage6c-mock.invalid/v1');
  await by('input-model-name').fill('stage6c-model');
  await by('btn-save-route').click();
  await expect(by('model-route-item')).toHaveCount(1);

  await by('tab-bookshelf').click();
  const sampleNovel = [
    '第一章 雾港敲门声',
    '',
    '深夜的大昌市笼罩在一层挥之不去的灰白浓雾之中。七中教学楼三层的走廊感应灯闪烁了三下，随即彻底熄灭。',
    '杨间握紧了手里微微发烫的旧手机，耳畔却隐约响起了一阵极有节奏的叩门声——咚，咚，咚。',
    '空气中弥漫着潮湿腐朽的铁锈气味，仿佛某种难以言喻的诡异正隔着木门静静伫立。',
    '',
    '第二章 暗廊微光',
    '',
    '雾色从窗口漫进教室，黑板上的字迹在暗光里显得格外刺目。',
  ].join('\n');

  await by('input-import-book').setInputFiles({
    name: '神秘复苏.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(sampleNovel, 'utf8'),
  });
  await expect(page.getByText('神秘复苏').first()).toBeVisible({ timeout: 10000 });

  // 2. Open 《神秘复苏》 in Reader, then enter Theater from Chapter 1 -> authentic canon excerpt + 3D portal & ZERO mobile Dock double-chin!
  await by('btn-open-book').click();
  await expect(by('book-reader-view')).toBeVisible({ timeout: 10000 });
  if (!(await by('btn-enter-theater-from-reader').isVisible())) {
    await by('btn-toggle-reader-hud').click();
  }
  await expect(by('btn-enter-theater-from-reader')).toBeVisible({ timeout: 5000 });
  await by('btn-enter-theater-from-reader').click();

  await expect(by('theater-stage')).toBeVisible({ timeout: 10000 });
  // Mobile global 4-tab Dock MUST be completely dismissed inside an immersive single-session stage
  await expect(by('mobile-floating-dock')).toHaveAttribute('data-dock-hidden', 'true');
  await expect(by('mobile-floating-dock')).toBeHidden();
  await expect(by('btn-theater-back-lobby')).toBeVisible();

  // Verify Open-Book Desk Stage mounted with mystery atmosphere & real canon excerpt (zero cartoon door or cluttered 4-card grid!)
  await expect(by('theater-opening-folio')).toBeVisible();
  await expect(by('theater-opening-folio')).toHaveAttribute('data-portal-motif', 'mystery');
  await expect(by('theater-desk-stage')).toBeVisible();
  await expect(by('theater-opening-folio')).toHaveAttribute('data-spread-state', 'open', { timeout: 6000 });
  await expect(by('theater-canon-scroll')).toContainText('神秘复苏');
  await expect(by('theater-canon-scroll')).toContainText('敲门声');

  // Zero horizontal overflow & header breathing room on 390x844
  const portalGeom = await page.evaluate(() => {
    const header = document.querySelector('[data-testid="theater-header"]')?.getBoundingClientRect();
    const title = document.querySelector('.ub-theater-title')?.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      titleTop: Math.round(title?.top ?? 0),
      headerHeight: Math.round(header?.height ?? 0),
    };
  });
  expect(portalGeom.overflow).toBe(false);
  expect(portalGeom.titleTop).toBeGreaterThanOrEqual(8);

  if (browserName === 'chromium') {
    await capture(page, '01-mobile-390-paper-canon-portal.png');
  }

  // 3. Send first user action -> 3D portal automatically unmounts (0 GPU in reading), then capture frameless cinema shot
  await by('input-theater-action').fill('我屏住呼吸推开走廊铁门，朝浓雾深处照去。');
  await by('btn-send-action').click();
  await expect(by('theater-stage')).toContainText('别碰那道门闩');
  await expect(by('input-theater-action')).toBeEnabled();

  // Opening desk folio must have unmounted once multi-turn reading started
  await expect(by('theater-desk-stage')).toHaveCount(0);

  // Shoot dark-noir frameless cinema still
  await by('btn-direct-shot').last().click();
  await by('btn-shoot').click();
  await expect(by('btn-open-lightbox').locator('img')).toBeVisible({ timeout: 20000 });
  const frameless = await by('btn-open-lightbox').evaluate((el) => {
    const cs = getComputedStyle(el);
    return { borderTop: cs.borderTopWidth, borderLeft: cs.borderLeftWidth };
  });
  expect(frameless.borderTop).toBe('0px');
  expect(frameless.borderLeft).toBe('0px');

  await by('theater-stage').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  if (browserName === 'chromium') {
    await capture(page, '02-mobile-390-paper-stage-cinema.png');
  }

  // 4. Slimmed Magnetic Edge-Docked Bookmark Orb: verify 5 high-value items & right-edge anchor; Dice/Deck live in topbar!
  const orb = by('theater-floating-orb');
  await expect(orb).toBeVisible();
  await expect(orb).toHaveAttribute('data-dock-side', 'right');
  await orb.click();
  await expect(by('theater-floating-orb-menu')).toBeVisible();
  await expect(by('orb-action-cardbook')).toBeVisible();
  await expect(by('orb-action-continuity')).toBeVisible();
  await expect(by('orb-action-templates')).toBeVisible();
  await expect(by('orb-action-vars')).toBeVisible();
  await expect(by('orb-action-more-tools')).toBeVisible();
  await expect(by('orb-action-dice')).toHaveCount(0);
  await expect(by('orb-action-deck')).toHaveCount(0);
  await expect(by('orb-action-branches')).toHaveCount(0);

  if (browserName === 'chromium') {
    await capture(page, '03-mobile-390-paper-orb-menu.png');
  }
  await page.keyboard.press('Escape');
  await expect(by('theater-floating-orb-menu')).toHaveCount(0);

  // Open 3D prism directly via topbar icon (Fate Dice defaults ON since Stage 7A)
  await by('btn-open-fate-dice').click();
  await expect(by('fate-dice-stage')).toBeVisible();
  await expect(page.locator('.ub-dice-header-mat')).toContainText('羊脂暖玉');
  await by('btn-dice-roll').click();
  await expect(by('fate-dice-stage')).toHaveAttribute('data-dice-phase', 'settled', { timeout: 6000 });
  await by('btn-dice-close').click();
  await expect(by('fate-dice-stage')).toHaveCount(0);

  // Add a cast member via Stage Drawer & verify 3D flipping card sheen via topbar Deck button
  await by('btn-open-theater-drawer').click();
  await by('drawer-tab-cast').click();
  await by('btn-new-cast').click();
  await by('input-cast-name').fill('沈青崖');
  await by('input-cast-role').fill('雾港守灯人');
  await by('btn-add-cast').click();
  await expect(by('cast-dossier-item')).toHaveCount(1);
  await by('btn-close-sheet').click();
  await expect(by('theater-drawer')).toHaveCount(0);

  await by('btn-open-character-deck').click();
  await expect(by('character-deck-overlay')).toBeVisible();
  await by('btn-deck-flip').click();
  await expect(by('deck-card-back')).toBeVisible();
  await by('btn-close-deck').click();

  // Drag magnetic orb from right edge to left edge -> verify magnetic snap & persistence
  const orbBox = await orb.boundingBox();
  expect(orbBox).not.toBeNull();
  if (orbBox) {
    const sx = orbBox.x + orbBox.width / 2;
    const sy = orbBox.y + orbBox.height / 2;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(48, sy - 60, { steps: 10 });
    await page.mouse.up();
  }
  await expect(orb).toHaveAttribute('data-dock-side', 'left');
  // Wait for 320ms spring settle before dragging back to right edge
  await page.waitForTimeout(380);

  // Drag back to right edge cleanly
  const leftBox = await orb.boundingBox();
  if (leftBox) {
    const sx = leftBox.x + leftBox.width / 2;
    const sy = leftBox.y + leftBox.height / 2;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(350, sy + 40, { steps: 12 });
    await page.mouse.up();
  }
  await expect(orb).toHaveAttribute('data-dock-side', 'right');

  // 5. Return to Theater Study Desk Lobby -> mobile global 4-tab Dock reappears cleanly
  await by('btn-theater-back-lobby').click();
  await expect(by('theater-lobby')).toBeVisible();
  await expect(by('theater-lobby-hero')).toContainText('神秘复苏');
  await expect(by('mobile-floating-dock')).toHaveAttribute('data-dock-hidden', 'false');
  await expect(by('mobile-floating-dock')).toBeVisible();

  if (browserName === 'chromium') {
    await capture(page, '04-mobile-390-paper-lobby.png');
  }

  // 6. Switch to Ink-Night theme + verify Ink-Night lobby, canon portal, stage & desktop 1280x800
  await by('tab-settings').click();
  await by('settings-appearance').click();
  await by('btn-theme-ink').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
  await by('tab-theater').click();
  await expect(by('theater-lobby')).toBeVisible();
  if (browserName === 'chromium') {
    await capture(page, '05-mobile-390-ink-lobby.png');
  }

  // Start a fresh canon session from Lobby Wizard Quick-Start to capture Ink-Night Open-Book Desk Stage
  await by('btn-lobby-start-book').click();
  await expect(by('story-launch-wizard')).toBeVisible();
  await by('wizard-btn-quick-start-book').click();
  await expect(by('theater-desk-stage')).toBeVisible();
  await expect(by('theater-opening-folio')).toHaveAttribute('data-spread-state', 'open', { timeout: 6000 });
  if (browserName === 'chromium') {
    await capture(page, '06-mobile-390-ink-canon-portal.png');
  }

  // Desktop 1280x800 captures (Ink-Night desk + Paper desk + Paper stage with cinema)
  if (browserName === 'chromium') {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(240);
    await capture(page, '07-desktop-1280-ink-canon-portal.png');

    await by('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await page.waitForTimeout(220);
    await capture(page, '08-desktop-1280-paper-canon-portal.png');

    // Return to lobby -> enter original story with frameless cinema shot -> capture desktop stage
    await by('btn-theater-back-lobby').click();
    await by('theater-lobby-session-item').first().click();
    await expect(by('btn-open-lightbox').locator('img')).toBeVisible({ timeout: 15000 });
    await by('theater-stage').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await capture(page, '09-desktop-1280-paper-stage-cinema.png');

    await by('rail-inkdrop-ink-night').click();
    await by('theater-stage').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await capture(page, '10-desktop-1280-ink-stage-cinema.png');
  }

  // 7. Verify fresh session opening desk renders cleanly in Paper mode
  await page.setViewportSize({ width: 390, height: 844 });
  await by('btn-theater-back-lobby').click();
  await by('tab-settings').click();
  if (await by('settings-back').isVisible()) {
    await by('settings-back').click();
  }
  await by('settings-quick-realm-paper').click();
  await by('tab-theater').click();
  await by('btn-lobby-new-free').click();
  await expect(by('theater-desk-stage')).toBeVisible();

  expect(errors).toEqual([]);
});
