import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { clickMainTab } from './navHelper.js';

const SHOT_DIR = path.resolve('artifacts/stage7c/screenshots');

function createAtmosphericPngBase64(variant: 1 | 2): string {
  const width = 360;
  const height = 240;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 4;
      const dx = (x - (variant === 1 ? width * 0.62 : width * 0.36)) / width;
      const dy = (y - height * 0.44) / height;
      const glow = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2.4);
      const mist = Math.max(0, Math.sin((x / width) * Math.PI) * (y / height) * 0.55);
      raw[idx] = Math.min(255, Math.round(14 + glow * (variant === 1 ? 172 : 84) + mist * 22));
      raw[idx + 1] = Math.min(255, Math.round(20 + glow * (variant === 1 ? 82 : 126) + mist * 34));
      raw[idx + 2] = Math.min(255, Math.round(26 + glow * (variant === 1 ? 48 : 148) + mist * 40));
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

const SHOT_PNG_1 = createAtmosphericPngBase64(1);
const SHOT_PNG_2 = createAtmosphericPngBase64(2);

// Minimal valid PCM WAV buffer (RIFF....WAVEfmt ....data....)
function makeMinimalWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numSamples = 400;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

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

test('Stage 7C: anti-face-swap visual anchors, multi-style presets, [img:] tag shoot & directed retake, group rounds, and custom TTS API', async ({
  page,
  browserName,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  const imageBodies: Array<Record<string, unknown>> = [];
  const ttsBodies: Array<Record<string, unknown>> = [];
  const chatBodies: Array<Record<string, unknown>> = [];
  let chatSeq = 0;

  await page.route('**/__dev_proxy*', async (route) => {
    const reqUrl = new URL(route.request().url());
    const target = reqUrl.searchParams.get('target') ?? '';
    const rawBody = route.request().postData() ?? '';

    if (target.includes('/images/generations')) {
      try {
        imageBodies.push(JSON.parse(rawBody) as Record<string, unknown>);
      } catch {
        imageBodies.push({});
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ b64_json: imageBodies.length === 1 ? SHOT_PNG_1 : SHOT_PNG_2 }] }),
      });
      return;
    }

    if (target.includes('/audio/speech')) {
      try {
        ttsBodies.push(JSON.parse(rawBody) as Record<string, unknown>);
      } catch {
        ttsBodies.push({});
      }
      await route.fulfill({
        status: 200,
        contentType: 'audio/wav',
        body: makeMinimalWavBuffer(),
      });
      return;
    }

    if (target.includes('/chat/completions')) {
      if (
        rawBody.includes('统一幕后场记总管') ||
        rawBody.includes('AI 剧情场记与连续性核查器') ||
        rawBody.includes('AI 人物建档与动态羁绊审阅器')
      ) {
        const sse =
          `data: ${JSON.stringify({ choices: [{ delta: { content: '{}' }, finish_reason: null }] })}\n\n` +
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n` +
          `data: [DONE]\n\n`;
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sse,
        });
        return;
      }
      chatSeq += 1;
      try {
        chatBodies.push(JSON.parse(rawBody) as Record<string, unknown>);
      } catch {
        chatBodies.push({});
      }
      const replyText =
        chatSeq === 1
          ? '林晚轻叩茶盏，眸光落在窗外雨帘：“阁下既已推门入席，不妨先听沈青说说今夜的来信。”'
          : '沈青展开怀中密笺，微微颔首：“三更鼓响前，城西渡口必有变数。”';
      const sse =
        `data: ${JSON.stringify({ choices: [{ delta: { content: replyText }, finish_reason: null }] })}\n\n` +
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n` +
        `data: [DONE]\n\n`;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sse,
      });
      return;
    }

    await route.abort();
  });

  // Start on mobile 390x844 (first-class viewport)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  // 1. Configure Chat + Image + Custom TTS routes via Tavern Compass Studio (real user path)
  await clickMainTab(page, 'tab-settings');
  await page.getByTestId('settings-go-workshop-compass').click();
  await expect(page.getByTestId('workshop-compass-studio')).toBeVisible();

  // Add Chat route
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-route-label').fill('测试主对话');
  await page.getByTestId('input-endpoint-url').fill('https://mock-chat.unbound.test/v1');
  await page.getByTestId('input-model-name').fill('gpt-4o-mini');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByTestId('model-route-item')).toHaveCount(1);

  // Add Image route
  await page.getByTestId('route-kind-image').click();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-route-label').fill('测试导演生图');
  await page.getByTestId('input-endpoint-url').fill('https://mock-img.unbound.test/v1');
  await page.getByTestId('input-model-name').fill('gpt-image-1');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByTestId('model-route-item')).toHaveCount(1);

  // Add Custom TTS route + bind per-character voice for 林晚
  await page.getByTestId('route-kind-tts').click();
  await expect(page.getByTestId('tts-settings-card')).toBeVisible();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-route-label').fill('自定义语音 API');
  await page.getByTestId('input-endpoint-url').fill('https://mock-tts.unbound.test/v1');
  await expect(page.getByTestId('route-target')).toContainText('/v1/audio/speech');
  await page.getByTestId('input-model-name').fill('gpt-4o-mini-tts');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByTestId('model-route-item')).toHaveCount(1);

  await page.getByTestId('tts-voice-chip-nova').click();
  await page.getByTestId('input-tts-instructions').fill('低沉克制的文学叙事腔');
  await page.getByTestId('input-tts-instructions').blur();
  await page.getByTestId('input-tts-cast-name').fill('林晚');
  await page.getByTestId('input-tts-cast-voice').fill('shimmer');
  await page.getByTestId('btn-add-cast-voice').click();
  await expect(page.getByTestId('tts-cast-voice-row')).toHaveCount(1);

  // Audition TTS route
  await page.getByTestId('btn-tts-audition').click();
  await expect(page.getByTestId('tts-status-note')).toContainText('试听已合成');
  expect(ttsBodies.length).toBe(1);
  expect(ttsBodies[0].voice).toBe('nova');

  if (browserName === 'chromium') {
    await capture(page, '01-mobile-paper-tts-route.png');
  }

  // 2. Import a Tavern card whose first_mes embeds an inline `[img: ...]` director tag
  await clickMainTab(page, 'tab-tavern', false, true);
  const cardWithImgTag = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: '林晚',
      description: '旧港茶楼的夜客。',
      personality: '清冷警觉。',
      scenario: '雨夜茶楼二层',
      first_mes:
        '窗外细雨如丝，茶烟袅袅升起。\n\n[img: 林晚换上夜行衣在茶楼安静饮茶，雨夜烛火映照窗棂]\n\n她微微抬眸，示意你在对面落座。',
      alternate_greetings: [],
    },
  };
  await page.getByTestId('input-import-card').setInputFiles({
    name: 'linwan-imgtag.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(cardWithImgTag), 'utf-8'),
  });
  await expect(page.getByText('林晚').first()).toBeVisible();

  // Launch session with the card
  await clickMainTab(page, 'tab-theater', false);
  const startCardBtn = page.locator('[data-testid="btn-lobby-start-card"], button:has-text("以角色卡入戏")').first();
  await startCardBtn.waitFor({ state: 'visible', timeout: 15_000 });
  await startCardBtn.click();
  await page.getByTestId('picker-card-item').first().click();
  await expect(page.getByTestId('theater-stage')).toBeVisible();

  // Verify inline [img: ...] tag card is rendered and raw `[img:` text is NOT exposed in prose
  await expect(page.getByTestId('inline-img-tag-card')).toHaveCount(1);
  await expect(page.getByTestId('inline-img-tag-card')).toContainText('林晚换上夜行衣在茶楼安静饮茶');
  await expect(page.locator('.ub-prose').first()).not.toContainText('[img:');

  // 3. Add two present cast members (林晚 & 沈青) so we can test Visual Anchors + Group Round
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-cast').click();
  await page.getByTestId('btn-new-cast').click();
  await page.getByTestId('input-cast-name').fill('林晚');
  await page.getByTestId('btn-add-cast').click();
  await page.getByTestId('btn-new-cast').click();
  await page.getByTestId('input-cast-name').fill('沈青');
  await page.getByTestId('btn-add-cast').click();
  await expect(page.getByTestId('cast-dossier-item')).toHaveCount(2);
  await page.getByTestId('btn-close-sheet').click();

  // 4. Configure Visual Anchor Sheet via Stage Drawer
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-visualAnchor').click();
  await expect(page.getByTestId('visual-anchor-sheet')).toBeVisible();

  await page.getByTestId('btn-toggle-world-advanced').click();
  await page.getByTestId('select-world-visual-genre').selectOption('mystery');
  await page.getByTestId('input-custom-world-tokens').fill('青石雨巷与昏黄煤油提灯');
  await page.getByTestId('style-preset-guofeng-ink').click();

  // Create a custom style preset
  await page.getByTestId('btn-new-custom-style').click();
  await page.getByTestId('input-custom-style-name').fill('雨夜胶片青橙');
  await page.getByTestId('input-custom-style-zh').fill('复古雨夜电影胶片抽帧，青橙冷暖光影');
  await page.getByTestId('btn-save-custom-style').click();
  await expect(page.getByTestId('visual-anchor-notice')).toContainText('雨夜胶片青橙');
  // Switch back to guofeng-ink for deterministic test check
  await page.getByTestId('style-preset-guofeng-ink').click();

  if (browserName === 'chromium') {
    await capture(page, '02-mobile-paper-visual-styles.png');
  }

  // Switch to Layered Anti-Face-Swap Character Anchors tab
  await page.getByTestId('visual-tab-characters').click();
  const linCard = page.locator('[data-testid="visual-sheet-card"][data-sheet-name="林晚"]');
  await linCard.getByTestId('btn-toggle-visual-sheet-edit').click();
  await linCard.locator('textarea').first().fill('冷白肤色，高束墨发配银簪，左眉尾一道细浅疤痕');
  await linCard.locator('input.ub-input[data-testid^="sheet-outfit-"]').fill('素青交领长衫');
  await linCard.locator('input.ub-input[data-testid^="sheet-weapon-"]').fill('三尺秋水长剑');

  // Verify live anti-face-swap preview: keeps scar/hairpin identity, yields old robe & sword in teahouse disguise
  await page.getByTestId('input-visual-test-scene').fill('林晚换上夜行衣在茶楼安静饮茶');
  const testOut = page.getByTestId('visual-test-output');
  await expect(testOut).toContainText('左眉尾一道细浅疤痕');
  await expect(testOut).not.toContainText('素青交领长衫');
  await expect(testOut).not.toContainText('三尺秋水长剑');

  if (browserName === 'chromium') {
    await capture(page, '03-mobile-paper-visual-anchors.png');
  }

  await page.getByTestId('btn-save-visual-anchors').click();
  await expect(page.getByTestId('visual-anchor-notice')).toContainText('已保存');
  await page.getByTestId('btn-close-sheet').click();

  // 5. Shoot directly from inline [img: ...] tag card
  await page.getByTestId('btn-shoot-inline-img-tag').click();
  await expect(page.getByTestId('cinema-shoot-panel')).toBeVisible();
  await expect(page.getByTestId('cinema-consistency-badges')).toContainText('防换脸锁定：林晚');
  await expect(page.getByTestId('cinema-consistency-badges')).toContainText('装束随剧情：林晚');
  await page.getByTestId('btn-shoot').click();

  // Frameless shot appears inline in transcript
  await expect(page.getByTestId('turn-cinema-shot')).toBeVisible();
  expect(imageBodies.length).toBe(1);
  const firstPrompt = String(imageBodies[0].prompt ?? '');
  expect(firstPrompt).toContain('左眉尾一道细浅疤痕');
  expect(firstPrompt).not.toContain('三尺秋水长剑');
  expect(firstPrompt).toContain('东方新中式水墨丹青');

  // 6. Test Directed Retake (6 modes + clean style swap without duplicate tokens)
  await page.getByTestId('btn-retake-shot').click();
  await expect(page.getByTestId('cinema-retake-directed-panel')).toBeVisible();
  await page.getByTestId('retake-action-correctIdentity').click();
  await page.getByTestId('retake-style-chip-cinematic-live').click();
  await page.getByTestId('input-retake-note').fill('强化左侧眉尾细疤与银簪反光');

  if (browserName === 'chromium') {
    await capture(page, '04-mobile-paper-directed-retake.png');
  }

  await page.getByTestId('btn-shoot').click();
  await expect(page.getByTestId('shot-version')).toContainText('第 2 版');
  expect(imageBodies.length).toBe(2);
  const retakePrompt = String(imageBodies[1].prompt ?? '');
  expect(retakePrompt).toContain('院线电影分镜剧照');
  expect(retakePrompt).not.toContain('东方新中式水墨丹青');
  expect(retakePrompt).toContain('强制防换脸辨识核校准');

  // 7. Test Per-Turn Custom TTS Playback button (uses 林晚's bound voice `shimmer` & strips `[img: ...]`)
  await page.getByTestId('btn-turn-tts').first().click();
  await expect.poll(() => ttsBodies.length).toBe(2);
  expect(ttsBodies[1].voice).toBe('shimmer');
  expect(String(ttsBodies[1].input ?? '')).toContain('窗外细雨如丝');
  expect(String(ttsBodies[1].input ?? '')).not.toContain('[img:');

  if (browserName === 'chromium') {
    await capture(page, '05-mobile-paper-stage-imgtag-shot-tts.png');
  }

  // 8. Test Multi-Cast Group Round Scheduler (Plan A: explicitly enable Group Chat Mode first)
  await page.getByTestId('btn-open-theater-drawer').click();
  await page.getByTestId('drawer-tab-mode').click();
  await page.getByTestId('toggle-group-chat-mode').click();
  await page.getByTestId('btn-close-sheet').click();
  await page.getByTestId('input-theater-action').fill('我推开木门坐到桌前，问二人今夜有何打算。');
  await page.getByTestId('btn-open-group-round').click();
  await expect(page.getByTestId('group-round-sheet')).toBeVisible();
  await expect(page.getByTestId('group-round-member-row')).toHaveCount(2);

  if (browserName === 'chromium') {
    await capture(page, '06-mobile-paper-group-round.png');
  }

  // Start step-by-step group round
  await page.getByTestId('btn-start-group-round').click();
  // Step 1 finishes (林晚 speaks), banner waits for Step 2 (沈青)
  await expect(page.getByTestId('group-round-banner')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('group-round-banner')).toContainText('下一位：沈青');
  // Advance Step 2 (沈青 speaks without duplicating user turn)
  await page.getByTestId('btn-group-round-next').click();
  await expect(page.getByTestId('group-round-banner')).toBeHidden({ timeout: 15_000 });
  await expect(page.getByTestId('theater-turn')).toHaveCount(4); // opening + 1 user + 林晚 + 沈青
  expect(chatBodies.length).toBe(2);

  // 9. Ink-Night (mobile 390x844) + Desktop 1280x800 (Paper + Ink-Night) visual audit captures
  if (browserName === 'chromium') {
    await setTheme(page, 'ink-night');
    await clickMainTab(page, 'tab-theater', true);
    await expect(page.getByTestId('inline-img-tag-card')).toBeVisible();
    await capture(page, '07-mobile-dark-stage-7c.png');

    await page.getByTestId('btn-open-theater-drawer').click();
    await page.getByTestId('drawer-tab-visualAnchor').click();
    await expect(page.getByTestId('visual-anchor-sheet')).toBeVisible();
    await capture(page, '08-mobile-dark-visual-anchor.png');
    await page.getByTestId('btn-close-sheet').click();

    await page.setViewportSize({ width: 1280, height: 800 });
    await capture(page, '09-desktop-dark-stage-7c.png');

    await setTheme(page, 'paper');
    await clickMainTab(page, 'tab-theater', true);
    await capture(page, '10-desktop-paper-stage-7c.png');
  }

  expect(errors).toEqual([]);
});
