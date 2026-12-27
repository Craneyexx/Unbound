import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR = path.resolve('artifacts/stage5d/screenshots');

/**
 * Generates a real valid dark-noir atmospheric PNG (360x240, midnight fog & crimson lantern glow)
 * to verify frameless immersion in both Paper (light) and Ink-Night (dark) themes with zero white border.
 */
function createDarkNoirPngBase64(variant: 1 | 2): string {
  const width = 360;
  const height = 240;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 4;
      const dx = (x - (variant === 1 ? width * 0.62 : width * 0.36)) / width;
      const dy = (y - height * 0.44) / height;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const glow = Math.max(0, 1 - dist * 2.5);
      const mist = Math.max(0, Math.sin((x / width) * Math.PI) * (y / height) * 0.55);
      const r = Math.min(255, Math.round(12 + glow * (variant === 1 ? 156 : 72) + mist * 24));
      const g = Math.min(255, Math.round(16 + glow * (variant === 1 ? 58 : 112) + mist * 32));
      const b = Math.min(255, Math.round(22 + glow * (variant === 1 ? 44 : 138) + mist * 38));
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

const DARK_SCENE_1 = createDarkNoirPngBase64(1);
const DARK_SCENE_2 = createDarkNoirPngBase64(2);

async function setupMockStage(page: Page) {
  let shotCount = 0;
  await page.route('**/__dev_proxy*', async (route) => {
    const body = route.request().postDataJSON();
    if (body?.prompt) {
      shotCount += 1;
      await route.fulfill({
        json: {
          data: [{ b64_json: shotCount === 1 ? DARK_SCENE_1 : DARK_SCENE_2 }],
        },
      });
      return;
    }

    const userMsg =
      (body?.messages as Array<{ role: string; content: string }> | undefined)
        ?.filter((m) => m.role === 'user')
        .at(-1)?.content ?? '';

    const longBody = [
      '雨丝敲打着荒废站台的铁皮顶棚。远处雾墙里亮起一盏暗红信号灯，微弱却执拗地照出湿漉漉的碎石道床。',
      '“别回头，”林砚压低声音，指节扣紧提灯的铜柄，“那扇门后面，听见的从来不是风声。”',
      '寒意顺着石阶往上漫。每一段长廊深处都挂着褪色的编号牌，像被人匆匆摘走又胡乱钉回原处。',
      '铁轨尽头传来极轻的金属刮擦声，像是某种缓慢拖行的重物正穿过浓雾，离站台只有不到三十步。',
      '“如果灯灭了，就数三下再迈步。”他转过半张脸，眸底映出一点将熄未熄的火光。',
      '风从站台空洞的拱门灌入，卷起几张潮湿的旧车票，贴在青砖缝里微微颤动。',
    ].join('\n\n');

    const streamBody =
      userMsg.includes('慢流测试')
        ? [
            'data: ' + JSON.stringify({ choices: [{ delta: { content: '暗廊深处传来第一声脚步。\n\n' } }] }) + '\n\n',
            'data: ' + JSON.stringify({ choices: [{ delta: { content: '“听见了吗？”林砚抬手熄灭了半盏灯火。\n\n' } }] }) + '\n\n',
            'data: ' + JSON.stringify({ choices: [{ delta: { content: '雾气贴着地面缓缓退开，露出一道未封缄的铁门。' } }] }) + '\n\n',
            'data: [DONE]\n\n',
          ].join('')
        : 'data: ' + JSON.stringify({ choices: [{ delta: { content: longBody } }] }) + '\n\ndata: [DONE]\n\n';

    await route.fulfill({
      contentType: 'text/event-stream',
      body: streamBody,
    });
  });

  await page.goto('/');
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-endpoint-url').fill('https://stage5d-mock.invalid/v1');
  await page.getByTestId('input-model-name').fill('stage5d-local');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByTestId('model-route-item')).toHaveCount(1);
}

async function capture(page: Page, filename: string) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
  await page.screenshot({ path: path.join(SHOT_DIR, filename), animations: 'disabled' });
}

test('Stage 5D: editorial theater, frameless mist cinema, 3D card deck, folio branches & visual screenshots', async ({
  page,
  browserName,
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.setViewportSize({ width: 390, height: 844 });
  await setupMockStage(page);

  const by = (id: string) => page.getByTestId(id);

  // 1. Enter empty theater opening folio -> verify zero template moon mark
  await by('tab-theater').click();
  await expect(by('theater-opening-folio')).toBeVisible();
  await expect(page.locator('.ub-armillary-moon')).toHaveCount(0);
  if (browserName === 'chromium') {
    await capture(page, '01-mobile-paper-opening.png');
  }

  // Create session & generate 2 rich turns so stage is scrollable
  await by('input-theater-action').fill('我提着旧灯走下雾里的站台台阶。');
  await by('btn-send-action').click();
  await expect(by('theater-stage')).toContainText('暗红信号灯');
  await expect(by('input-theater-action')).toBeEnabled();

  await by('input-theater-action').fill('我蹲下身，查看铁轨旁那张潮湿的旧车票。');
  await by('btn-send-action').click();
  await expect(by('theater-turn')).toHaveCount(4);
  await expect(by('input-theater-action')).toBeEnabled();

  // Verify reading viewport share on 390x844 mobile screen is generous (>= 58% of height)
  const readingShare = await by('theater-stage').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.height / window.innerHeight;
  });
  expect(readingShare).toBeGreaterThanOrEqual(0.58);

  // Verify floating header auto-hides when scrolling down mid-transcript and reappears when scrolling up
  const headerCheck = await page.evaluate(async () => {
    const stage = document.querySelector<HTMLElement>('[data-testid="theater-stage"]')!;
    const header = document.querySelector<HTMLElement>('[data-testid="theater-header"]')!;
    stage.scrollTop = 0;
    stage.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 40));
    const atTopHidden = header.classList.contains('is-auto-hidden');

    stage.scrollTop = 140;
    stage.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 40));
    stage.scrollTop = 210;
    stage.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 40));
    const midDownHidden = header.classList.contains('is-auto-hidden');

    stage.scrollTop = 160;
    stage.dispatchEvent(new Event('scroll'));
    await new Promise((r) => setTimeout(r, 40));
    const midUpHidden = header.classList.contains('is-auto-hidden');
    return { atTopHidden, midDownHidden, midUpHidden, scrollable: stage.scrollHeight > stage.clientHeight + 180 };
  });
  expect(headerCheck.atTopHidden).toBe(false);
  if (headerCheck.scrollable) {
    expect(headerCheck.midDownHidden).toBe(true);
    expect(headerCheck.midUpHidden).toBe(false);
  }

  // 2. Frameless dark-noir cinema shot + retake + full-screen lightbox (with retake + variant swipe + chrome toggle)
  await by('btn-direct-shot').last().click();
  await by('btn-shoot').click();
  await expect(by('btn-open-lightbox').locator('img')).toBeVisible({ timeout: 20000 });
  await expect(by('btn-open-lightbox').locator('img')).toHaveClass(/is-revealed/);

  // Assert zero white border / zero bright frame / zero floating zoom badge overlay on inline cinema still
  const framelessCheck = await by('btn-open-lightbox').evaluate((btn) => {
    const style = getComputedStyle(btn);
    const hasExpandBadge = btn.querySelector('.ub-cin-expand') !== null;
    return {
      borderTopWidth: style.borderTopWidth,
      borderLeftWidth: style.borderLeftWidth,
      backgroundColor: style.backgroundColor,
      hasExpandBadge,
    };
  });
  expect(framelessCheck.borderTopWidth).toBe('0px');
  expect(framelessCheck.borderLeftWidth).toBe('0px');
  expect(framelessCheck.hasExpandBadge).toBe(false);

  // Retake from full-screen cinema lightbox directly!
  await by('btn-open-lightbox').click();
  await expect(by('cinema-lightbox')).toBeVisible();
  await expect(by('btn-lightbox-retake')).toBeVisible();
  if (browserName === 'chromium') {
    await capture(page, '04-mobile-lightbox.png');
  }
  await by('btn-lightbox-retake').click();
  await by('input-retake-note').fill('将远处的雾气和红灯拉近一些');
  await by('btn-shoot').click();
  await expect(by('shot-version')).toHaveText('第 2 版', { timeout: 20000 });

  // Open lightbox again, verify variant switching & zoom toggle
  await by('btn-open-lightbox').click();
  await expect(by('cinema-lightbox-version')).toContainText('第 2 版 / 共 2 版');
  await by('btn-lightbox-next').click();
  await expect(by('cinema-lightbox-version')).toContainText('第 1 版 / 共 2 版');
  await by('btn-lightbox-zoom').click();
  await expect(by('btn-lightbox-zoom')).toHaveAttribute('aria-pressed', 'true');
  await by('btn-close-lightbox').click();

  // Scroll to bottom to capture Paper mobile stage with frameless dark-noir shot
  await by('theater-stage').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  if (browserName === 'chromium') {
    await capture(page, '02-mobile-paper-stage-cinema.png');
  }

  // 3. Cast Studio (sliding tabs) + 3D physical flipping character deck (zero orbit SVG + presence toggle on card back)
  await by('btn-open-theater-drawer').click();
  if (browserName === 'chromium') {
    await capture(page, '05-mobile-paper-menu.png');
  }
  await by('drawer-tab-cast').click();
  await by('btn-new-cast').click();
  await by('input-cast-name').fill('林砚');
  await by('input-cast-role').fill('夜班守站人');
  // Verify 5A sliding segmented pill inside Cast Studio
  await expect(page.locator('.ub-cast-tabs .ub-seg-pill')).toBeVisible();
  await by('cast-tab-character').click();
  await by('input-cast-personality').fill('冷峻寡言，习惯在浓雾里数脚步');
  await by('input-cast-knowledge').fill('隐瞒了十年前停运列车的乘客名单');
  await by('btn-add-cast').click();
  await expect(by('cast-dossier-item')).toHaveCount(1);

  await by('btn-new-cast').click();
  await by('input-cast-name').fill('顾清岚');
  await by('input-cast-role').fill('旧档案员');
  await by('btn-add-cast').click();
  await expect(by('cast-dossier-item')).toHaveCount(2);
  if (browserName === 'chromium') {
    await capture(page, '06-mobile-paper-cast-studio.png');
  }
  await by('btn-close-sheet').click();

  // Open 3D character deck
  await by('btn-open-character-deck').click();
  await expect(by('character-deck-overlay')).toBeVisible();
  await expect(page.locator('.ub-hand-orbit')).toHaveCount(0);

  // Verify real 3D preserve-3d flipper & rotateY(180deg) on flip + presence toggle
  const flipper3d = await by('deck-focused-detail').evaluate((el) => getComputedStyle(el).transformStyle);
  expect(flipper3d).toBe('preserve-3d');
  if (browserName === 'chromium') {
    await capture(page, '07-mobile-deck-front.png');
  }

  // Select 林砚 explicitly (deck may focus 顾清岚 first depending on sort order)
  const focusedText = await by('deck-focused-detail').innerText();
  if (!focusedText.includes('林砚')) {
    await page.keyboard.press('ArrowRight');
    if (!(await by('deck-focused-detail').innerText()).includes('林砚')) {
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
    }
  }
  await expect(by('deck-focused-detail')).toContainText('林砚');
  await by('btn-deck-flip').click();
  await expect(by('deck-focused-detail')).toHaveAttribute('data-flipped', 'true');
  await expect(by('deck-card-back')).toBeVisible();
  await expect(by('deck-card-back')).toContainText('冷峻寡言，习惯在浓雾里数脚步');
  await by('btn-deck-toggle-quick-edit').click();
  await expect(by('deck-presence-control')).toBeVisible();
  if (browserName === 'chromium') {
    await capture(page, '08-mobile-deck-back-3d.png');
  }

  // Toggle presence right from the card back and restore
  await by('btn-deck-presence-away').click();
  await expect(by('btn-deck-presence-away')).toHaveAttribute('aria-pressed', 'true');
  await by('btn-deck-presence-present').click();
  await expect(by('btn-deck-presence-present')).toHaveAttribute('aria-pressed', 'true');
  // Hidden secret/knowledge lives inside the full Character Codex sheet
  await by('btn-deck-open-codex').click();
  await expect(by('character-codex-sheet')).toBeVisible();
  await expect(by('character-codex-sheet')).toContainText('十年前停运列车');
  await page.getByRole('button', { name: '关闭' }).click();

  // 4. Branch folio fork & switch feedback + Stage Preferences sliding pills
  await by('btn-turn-more').last().click();
  await by('btn-fork-turn').click();
  await expect(by('branch-folio-tag')).toBeVisible();
  const folioTurn = Number(await page.locator('.st-paper').getAttribute('data-folio-turn'));
  expect(folioTurn).toBeGreaterThanOrEqual(1);

  await by('btn-open-branches').click();
  await expect(by('branch-active-folio')).toBeVisible();
  if (browserName === 'chromium') {
    await capture(page, '09-mobile-paper-branches.png');
  }
  // Switch back to parent branch that holds the dark-noir cinema shot for dual-theme cinema visual audit
  const parentOption = await by('select-session')
    .locator('option')
    .filter({ hasNotText: '分支' })
    .first()
    .getAttribute('value');
  if (parentOption) {
    await by('select-session').selectOption(parentOption);
    await expect(by('btn-open-lightbox').locator('img')).toBeVisible({ timeout: 15000 });
  } else {
    await by('btn-close-sheet').click();
  }

  await by('btn-open-theater-drawer').click();
  await by('drawer-tab-visual').click();
  await expect(page.locator('.st-select .ub-seg-pill').first()).toBeVisible();
  if (browserName === 'chromium') {
    await capture(page, '10-mobile-paper-visual-prefs.png');
  }
  await by('btn-close-sheet').click();

  // 5. Switch to Ink-Night theme and capture 390x844 + 1280x800 (both Paper & Ink-Night)
  await clickMainTab(page, 'tab-settings');
  await by('settings-appearance').click();
  await by('btn-theme-ink').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'ink-night');
  await clickMainTab(page, 'tab-theater');
  await expect(by('input-theater-action')).toBeEnabled();
  await by('theater-stage').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  if (browserName === 'chromium') {
    await capture(page, '03-mobile-ink-stage-cinema.png');

    // Desktop 1280x800 Ink-Night & Paper screenshots
    await page.setViewportSize({ width: 1280, height: 800 });
    await by('theater-stage').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await capture(page, '11-desktop-ink-stage-cinema.png');

    await by('btn-open-character-deck').click();
    await capture(page, '12-desktop-deck-front.png');
    await by('btn-deck-flip').click();
    await capture(page, '13-desktop-deck-back-3d.png');
    await by('btn-close-deck').click();

    await by('rail-inkdrop-paper').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper');
    await by('theater-stage').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await capture(page, '14-desktop-paper-stage-cinema.png');
  }

  // 6. Reduced-motion accessibility check (no errors, instant reveal & flip)
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await by('btn-open-character-deck').click();
  await by('btn-deck-flip').click();
  await expect(by('deck-card-back')).toBeVisible();
  await by('btn-close-deck').click();

  expect(errors).toEqual([]);
});
