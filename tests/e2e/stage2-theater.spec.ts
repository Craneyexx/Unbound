import { test, expect, type Page } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { clickMainTab } from './navHelper.js';

const dock = '旧渡口 · 雨后，青石阶下停着一条乌篷船';
const line = '“你看，”她轻声说，“船头的灯，怎么又亮了？”';
const intro =
  '柳梢上的雨滴落进河里。对岸几盏灯隔着白雾，像未曾寄出的信。\n\n沈青崖从廊下走来，把灯笼搁在青石阶上。';
const prose =
  '阿宁把铜钥匙还给了我。\n\n' +
  line +
  '\n\n河面静了一瞬。沈青崖抬起手，指向雾气尽头的渡船。那里的缆绳不知什么时候已经松开了。';
const draft = '  等这阵雨过去。\n我的草稿  ';
const choice = '举起灯，照一照船头。';
const rewritten = '渡口雨歇，阿宁交还了钥匙。雾里那艘船重新亮起了灯。';
const portrait = readFileSync('tests/fixtures/stage2-portrait.png');
const retake = readFileSync('tests/fixtures/stage2-retake.png');
const scene = readFileSync('tests/fixtures/stage2-scene.png');

async function installRoute(page: Page) {
  const prompts: string[] = [],
    images: Record<string, string>[] = [];
  await page.route('**/__dev_proxy*', async (route) => {
    const data = route.request().postDataJSON();
    if (data.prompt) {
      images.push(data);
      const isPortrait = data.prompt.includes('角色定妆照');
      await route.fulfill({
        json: {
          data: [
            {
              b64_json: (isPortrait
                ? portrait
                : data.prompt.includes('【重拍微调】') ||
                    data.prompt.includes('【定向重拍指令')
                  ? retake
                  : scene
              ).toString('base64'),
            },
          ],
        },
      });
      return;
    }
    const text = data.messages.map((m: { content: string }) => m.content).join('\n');
    if (text.includes('统一幕后场记总管')) {
      await route.fulfill({
        contentType: 'text/event-stream',
        body:
          'data: ' +
          JSON.stringify({ choices: [{ delta: { content: '{"dialogueSpeakers":{}}' } }] }) +
          '\n\ndata: [DONE]\n\n',
      });
      return;
    }
    prompts.push(text);
    const content = text.includes('下一步行动')
      ? JSON.stringify([choice, '听一听岸边的水声。'])
      : text.includes('前情整理')
        ? rewritten
        : prompts.length === 1
          ? intro + '\n\n阿宁从我手里接过了铜钥匙。'
          : prose + '\n<UB_MEMORY_V1>\ninvalid';
    await route.fulfill({
      contentType: 'text/event-stream',
      body:
        'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n',
    });
  });
  await page.goto('/');
  await page.getByTestId('tab-settings').click();
  await page.getByTestId('settings-go-workshop-compass').click();
  await page.getByTestId('route-add').click();
  await page.getByTestId('input-endpoint-url').fill('https://offline-stage.invalid/v1');
  await page.getByTestId('input-model-name').fill('theater-local');
  await page.getByTestId('btn-save-route').click();
  await expect(page.getByTestId('model-route-item')).toHaveCount(1);
  return { prompts, images };
}

for (const [width, height] of [
  [1280, 800],
  [390, 844],
]) {
  test(
    'stage2 full studio, saved branches, explicit assistance and illustrated gallery ' + width,
    async ({ page, browserName }) => {
      test.setTimeout(180_000);
      const problems: string[] = [];
      page.on('pageerror', (err) => problems.push(err.message));
      await page.setViewportSize({ width, height });
      const by = (id: string) => page.getByTestId(id);
      const tap = async (id: string) => {
        if (id.startsWith('tab-')) {
          await clickMainTab(page, id);
          return;
        }
        await by(id).click();
      };
      const fill = (id: string, text: string) => by(id).fill(text);
      const close = async () => {
        if (await by('request-log-center').isVisible().catch(() => false)) {
          await tap('tab-theater');
          await by('theater-stage').evaluate((el) => {
            el.scrollTop = 0;
          });
          return;
        }
        await tap('btn-close-sheet');
      };
      const open = async (id: string) => {
        await tap('btn-open-theater-drawer');
        if (id === 'logs') {
          await tap('btn-menu-open-log-center');
          await expect(by('request-log-center')).toBeVisible();
          return;
        }
        await tap('drawer-tab-' + id);
      };
      const ready = async () => {
        await expect(by('input-theater-action')).toBeEnabled();
        await expect(by('btn-open-theater-drawer')).toBeEnabled();
      };
      // Observe clipboard text and binary image writes without touching the host clipboard.
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (text: string) => {
              (window as unknown as { stageCopy: string }).stageCopy = text;
            },
            write: async (items: ClipboardItem[]) => {
              const first = items[0];
              if (!first) return;
              const blob = await first.getType('image/png');
              const buf = new Uint8Array(await blob.arrayBuffer());
              let bin = '';
              for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
              (window as unknown as { stageImageCopy: string }).stageImageCopy = btoa(bin);
            },
          },
        });
      });
      const copied = (part: string) =>
        page.evaluate(
          (p) => (window as unknown as { stageCopy?: string }).stageCopy?.includes(p) ?? false,
          part,
        );
      const { prompts, images } = await installRoute(page);
      const send = async (text: string, reply: string) => {
        await ready();
        await fill('input-theater-action', text);
        await tap('btn-send-action');
        await expect(by('theater-stage')).toContainText(reply);
        await ready();
      };
      await tap('tab-theater');
      await tap('btn-open-theater-drawer');
      await tap('btn-new-session');
      await ready();
      await tap('btn-open-branches');
      await page.getByText('管理当前存档').click();
      await page.getByLabel('存档名', { exact: true }).fill('雾渡来信');
      await page.getByRole('button', { name: '改名', exact: true }).click();
      await close();
      await send('我在渡口收起伞，递出铜钥匙。', '柳梢上的雨滴');
      await fill('input-theater-action', '留在旧路的原稿');
      await by('btn-turn-more').last().click();
      await tap('btn-fork-turn');
      await expect(by('btn-open-branches')).toContainText('分支');
      await ready();
      await expect(by('input-theater-action')).toHaveValue('');
      await open('cast');
      await tap('btn-new-cast');
      await fill('input-cast-name', '沈青崖');
      await fill('input-cast-role', '掌灯人');
      await fill('input-cast-bio', '在江边守灯多年。');
      await tap('cast-tab-character');
      await fill('input-cast-personality', '沉静谨慎，习惯先听后说');
      await fill('input-cast-goal', '等最后一班船靠岸');
      await fill('input-cast-voice', '只说短句');
      await fill('input-cast-knowledge', '不知阿宁为何离开渡口');
      await tap('cast-tab-appearance');
      await fill('input-cast-hair', '乌黑高马尾');
      await fill('input-cast-outfit', '藏青粗布长衫');
      await fill('input-cast-eyes', '深褐色');
      await fill('input-cast-face', '眉骨分明');
      await fill('input-cast-build', '身形修长');
      await fill('input-cast-props', '一盏纸灯');
      await tap('cast-lock-outfit');
      await tap('cast-lock-outfit');
      await tap('btn-add-cast');
      await expect(by('cast-dossier-item')).toHaveCount(1);
      await tap('btn-new-cast');
      await fill('input-cast-name', '阿宁');
      await fill('input-cast-role', '摆渡人');
      await tap('cast-tab-relationships');
      await by('select-rel-target').selectOption({ index: 1 });
      await fill('input-rel-label', '旧识');
      await fill('input-rel-note', '一同在渡口守过夜。');
      await tap('btn-add-rel');
      await tap('btn-edit-rel');
      await fill('input-rel-label', '旧友');
      await tap('btn-add-rel');
      await expect(by('cast-relationship')).toContainText('旧友');
      await tap('btn-add-cast');
      await expect(by('cast-dossier-item')).toHaveCount(2);
      await close();
      await open('bank');
      await fill('input-databank-title', '渡口旧录');
      await fill('input-databank-content', '每当江上起雾，渡口的灯便会一直亮着。');
      await tap('btn-add-databank');
      await expect(by('databank-item')).toBeVisible();
      await expect(by('toggle-databank')).toBeChecked();
      await tap('toggle-databank');
      await expect(by('toggle-databank')).not.toBeChecked();
      await close();
      await open('bank');
      await expect(by('toggle-databank')).not.toBeChecked();
      await tap('toggle-databank');
      await expect(by('toggle-databank')).toBeChecked();
      await close();
      await tap('btn-open-character-deck');
      const deckName = (await by('deck-focused-detail').innerText()).includes('阿宁') ? '阿宁' : '沈青崖';
      await tap('btn-deck-call-speaker');
      await expect(by('speaker-chip').filter({ hasText: deckName })).toHaveClass(/is-active/);
      await send('我走近渡口，伸手接过那盏灯。', '船头的灯，怎么又亮了？');
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain('只说短句');
      expect(prompts[1]).toContain('旧友');
      expect(prompts[1]).toContain('渡口旧录');
      await expect(page.locator('.st-dialogue').last()).toHaveText('“船头的灯，怎么又亮了？”');
      await fill('input-theater-action', draft);
      await tap('btn-toggle-suggestions');
      await tap('btn-ai-suggestions');
      await expect(by('assist-preview')).not.toContainText('我的草稿');
      expect(prompts).toHaveLength(2);
      await tap('btn-confirm-assist');
      await expect(by('action-suggestion-chip').first()).toHaveText(choice);
      expect(prompts).toHaveLength(3);
      expect(prompts[2]).not.toContain('我的草稿');
      await by('action-suggestion-chip').first().click();
      await expect(by('input-theater-action')).toHaveValue(draft);
      await tap('btn-confirm-append-draft');
      await by('action-suggestion-chip').first().click();
      await expect(by('input-theater-action')).toHaveValue(draft + '\n' + choice);
      await tap('btn-toggle-suggestions');
      await open('recap');
      await tap('btn-polish-recap');
      expect(prompts).toHaveLength(3);
      await tap('btn-confirm-assist');
      await expect(by('polished-recap')).toContainText(rewritten);
      expect(prompts).toHaveLength(4);
      await close();
      await open('cinema');
      await by('cinema-size').selectOption('1792x1024');
      await by('cinema-framing').selectOption('wide');
      await by('cinema-scope').selectOption('throughMoment');
      await fill('cinema-style', '青绿水墨，水汽朦胧，灯色温暖');
      await tap('cinema-tab-locations');
      for (const text of [dock, '河对岸 · 长街灯影']) {
        await fill('input-cinema-location', text);
        await tap('btn-add-location');
      }
      await by('cinema-location-item').filter({ hasText: dock }).click();
      await tap('btn-save-cinema');
      await expect(by('cinema-notice')).toContainText('已保存');
      await close();
      await by('btn-direct-shot').last().click();
      await expect(by('cinema-source-excerpt')).toContainText(line);
      await by('cinema-scope').selectOption('highlight');
      await expect(by('cinema-moment')).toBeVisible();
      await by('cinema-moment').selectOption({ index: 0 });
      await expect(by('cinema-source-excerpt')).not.toContainText('松开了');
      await by('cinema-scope').selectOption('throughMoment');
      expect(images).toHaveLength(0);
      await tap('btn-shoot');
      await expect(by('btn-open-lightbox').locator('img')).toBeVisible({ timeout: 20000 });
      const original = await by('turn-cinema-shot').getAttribute('data-shot-id');
      await tap('btn-open-lightbox');
      await expect(by('cinema-lightbox-version')).toContainText('第 1 版');
      await expect(by('btn-copy-image')).toBeEnabled();
      await tap('btn-copy-image');
      const clipboardBytes = async () =>
        Buffer.from(
          await page.evaluate(
            () => (window as unknown as { stageImageCopy?: string }).stageImageCopy || '',
          ),
          'base64',
        );
      await expect.poll(async () => (await clipboardBytes()).equals(scene)).toBe(true);
      await tap('btn-close-lightbox');
      expect(images[0].prompt).toContain(dock);
      expect(images[0].prompt).toContain('藏青粗布长衫');
      await tap('btn-retake-shot');
      await fill('input-retake-note', '让雾气再淡一些');
      await tap('btn-cinema-settings');
      await tap('btn-return-to-shoot');
      await expect(by('input-retake-note')).toHaveValue('让雾气再淡一些');
      await tap('btn-cinema-settings');
      await page.keyboard.press('Escape');
      await expect(by('input-retake-note')).toHaveValue('让雾气再淡一些');
      await tap('btn-shoot');
      await expect(by('btn-shot-next')).toBeVisible({ timeout: 20000 });
      expect(images).toHaveLength(2);
      expect(images[1].prompt).toContain('让雾气再淡一些');
      await expect(by('turn-cinema-shot')).not.toHaveAttribute('data-shot-id', original!);
      await expect(by('shot-version')).toHaveText('第 2 版');
      await tap('btn-shot-next');
      await expect(by('turn-cinema-shot')).toHaveAttribute('data-shot-id', original!);
      await expect(by('shot-version')).toHaveText('第 1 版');
      await tap('btn-open-character-deck');
      await tap('btn-deck-portrait');
      await expect(by('cinema-size')).toHaveValue('1024x1792');
      await expect(by('cinema-framing')).toHaveValue('close');
      await tap('btn-shoot');
      await expect(by('btn-adopt-portrait')).toBeEnabled({ timeout: 20000 });
      await close();
      await tap('btn-open-character-deck');
      await expect(by('deck-portrait-img')).toHaveCount(0);
      await tap('btn-deck-portrait');
      await tap('btn-adopt-portrait');
      await expect(by('cinema-notice')).toContainText('已采用');
      expect(images).toHaveLength(3);
      expect(images[2].size).toBe('1024x1792');
      expect(images[2].prompt).toContain('【景别】近景');
      await close();
      await page.reload();
      await tap('tab-theater');
      await ready();
      await expect(by('input-theater-action')).toHaveValue(draft + '\n' + choice);
      await expect(by('theater-turn')).toHaveCount(4);
      await by('theater-stage').evaluate((el) => { el.scrollTop = 0; });
      await page.waitForTimeout(250);
      await tap('btn-open-branches');
      const select = by('select-session');
      const parentId = await select
        .locator('option')
        .filter({ hasNotText: '分支' })
        .first()
        .getAttribute('value');
      const childId = await select.inputValue();
      await select.selectOption(parentId!);
      await expect(by('input-theater-action')).toHaveValue('留在旧路的原稿');
      await expect(by('turn-cinema-shot')).toHaveCount(0);
      await tap('btn-open-branches');
      await select.selectOption(childId);
      await expect(by('input-theater-action')).toHaveValue(draft + '\n' + choice);
      await fill('input-theater-action', '');

      for (const theme of ['paper', 'ink-night']) {
        await tap('tab-settings');
        await page.getByTestId('settings-appearance').click();
        await tap(theme === 'paper' ? 'btn-theme-paper' : 'btn-theme-ink');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await tap('tab-theater');
        await ready();
        await expect(by('btn-shot-next')).toBeVisible();
        const dir = path.resolve(
          'artifacts/stage2',
          process.env.UNBOUND_REVIEW ?? 'screens',
          browserName + '-' + width + '-' + theme,
        );
        mkdirSync(dir, { recursive: true });
        const snap = async (name: string) => {
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise<void>((done) =>
              requestAnimationFrame(() => requestAnimationFrame(() => done())),
            );
          });
          await page.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled' });
          const issues = await page.evaluate(() => {
            const modal =
              document.querySelector<HTMLElement>('.ub-cin-lightbox') ??
              document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
            const root =
              modal ??
              document.querySelector<HTMLElement>('.ub-main-theater') ??
              document.querySelector<HTMLElement>('main')!;
            const area = root.querySelector('.st-sheet-body') ?? root;
            const fields = Array.from(
              root.querySelectorAll<HTMLElement>(
                'textarea,input:not([type]),input[type="text"],input[type="search"]',
              ),
            ).filter(
              (n) =>
                n.getClientRects().length &&
                innerWidth < 900 &&
                parseFloat(getComputedStyle(n).fontSize) < 16,
            );
            const r = root.getBoundingClientRect();
            return {
              overflow: Math.max(0, area.scrollWidth - area.clientWidth - 1),
              small: fields.map((f) => f.dataset.testid),
              onscreen:
                r.top >= -1 &&
                r.left >= -1 &&
                r.bottom <= innerHeight + 1 &&
                r.right <= innerWidth + 1,
            };
          });
          expect(issues, name).toEqual({ overflow: 0, small: [], onscreen: true });
        };
        await expect(by('btn-open-lightbox').locator('img')).toBeVisible();
        await by('theater-stage').evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        await snap('28-illustrated');
        await by('theater-stage').evaluate((el) => {
          el.scrollTop = 0;
        });
        const fitConfirm = async (id: string) => {
          const button = by(id);
          await expect(button).toBeInViewport({ ratio: 1 });
          const region = page.getByRole('region', { name: '即将发送的完整内容' });
          await region.locator('summary').click();
          await expect(region.locator('details pre')).toBeVisible();
          await expect(button).toBeInViewport({ ratio: 1 });
          await region.locator('summary').click();
        };
        await snap('01-stage');
        await expect(by('btn-to-bottom')).toBeVisible();
        // An individual button can be visible but almost entirely clipped by the speaker strip.
        await expect(by('speaker-chip-all')).toBeInViewport({ ratio: 1 });
        await expect(by('speaker-chip').first()).toBeInViewport({ ratio: 1 });
        await expect(by('speaker-chip').last()).toBeInViewport({ ratio: 1 });
        await tap('btn-toggle-suggestions');
        await snap('02-actions');
        await tap('btn-ai-suggestions');
        await fitConfirm('btn-confirm-assist');
        await snap('03-suggestions-preview');
        await page.keyboard.press('Escape');
        await expect(by('theater-drawer')).toHaveCount(0);
        await tap('btn-toggle-suggestions');
        await by('btn-turn-more').first().click();
        await snap('04-tools');
        await page.mouse.click(5, 5);
        await expect(by('theater-drawer')).toHaveCount(0);
        await by('btn-turn-more').last().click();
        await tap('btn-edit-turn');
        await expect(page.getByLabel('本幕正文')).toHaveValue(prose);
        await snap('29-edit');
        await close();
        await tap('btn-open-theater-drawer');
        await snap('05-menu');
        await tap('drawer-tab-visual');
        const motifs = by('motif-grid').getByRole('button');
        await expect(motifs).toHaveCount(8);
        expect(
          await motifs.evaluateAll(
            (els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().y))).size,
          ),
        ).toBe(2);
        await snap('06-visual');
        await close();
        for (const id of ['mode', 'bank', 'session']) {
          await open(id);
          await snap('07-' + id);
          await close();
        }
        await tap('btn-open-branches');
        await tap('btn-toggle-branch-diff');
        await expect(by('branch-diff-panel')).toContainText('铜钥匙 → 我');
        await snap('08-branches');
        await close();
        await open('memory');
        await snap('09-memory');
        await by('btn-preview-memory-repair').first().click();
        await expect(by('memory-repair-preview')).toContainText(
          'https://offline-stage.invalid/v1/chat/completions',
        );
        await fitConfirm('btn-confirm-memory-repair');
        await snap('10-memory-preview');
        await page.getByRole('button', { name: '取消', exact: true }).click();
        await expect(by('memory-pending-item')).toHaveCount(2);
        await close();
        await open('recap');
        await expect(by('polished-recap')).toContainText(rewritten);
        await snap('11-recap');
        await tap('btn-copy-recap');
        await expect.poll(() => copied('铜钥匙')).toBe(true);
        await tap('btn-polish-recap');
        await fitConfirm('btn-confirm-assist');
        await snap('12-recap-preview');
        const preview = page.getByRole('region', { name: '即将发送的完整内容' });
        if (await preview.evaluate((el) => el.scrollHeight > el.clientHeight + 1)) {
          await expect(by('preview-more')).toBeVisible();
          await preview.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          });
          await expect(by('preview-more')).toHaveCount(0);
        }
        await close();
        await open('logs');
        await expect(by('request-log-item').count()).resolves.toBeGreaterThanOrEqual(3);
        if (await by('log-filter-narration').isVisible().catch(() => false)) {
          await tap('log-filter-narration');
        }
        // Pick the narration entry whose bank hits contain 渡口旧录
        let matched = false;
        const logCount = await by('request-log-item').count();
        for (let i = 0; i < logCount; i++) {
          await by('request-log-item').nth(i).click();
          const hitsText = await by('bank-hits-section').innerText().catch(() => '');
          if (hitsText.includes('渡口旧录')) {
            matched = true;
            break;
          }
        }
        expect(matched).toBe(true);
        await expect(by('bank-hits-section')).toContainText('渡口旧录');
        await expect(by('request-payload')).toContainText('沈青崖');
        await snap('13-logs');
        await tap('btn-copy-log');
        await expect.poll(() => copied('渡口旧录')).toBe(true);
        expect(await copied('我的草稿')).toBe(false);
        await close();
        await tap('btn-open-character-deck');
        await expect(by('deck-portrait-img')).toBeVisible();
        await expect(by('character-deck-overlay')).toHaveCSS('background-color', 'rgb(6, 13, 22)');
        await expect(page.locator('[data-testid=deck-fan-card][data-offset="1"]')).toHaveCount(1);
        await page.waitForTimeout(350);
        await snap('14-deck');
        await tap('btn-deck-flip');
        if (!(await by('deck-card-back').innerText()).includes('旧友')) {
          await tap('btn-deck-flip');
          await tap('btn-deck-next');
          await tap('btn-deck-flip');
        }
        await expect(by('deck-card-back')).toContainText('旧友');
        await page.waitForTimeout(350);
        await snap('15-deck-back');
        await tap('btn-close-deck');
        await open('cast');
        await expect(by('cast-portrait-img')).toBeVisible();
        await snap('16-roster');
        await by('btn-edit-cast').first().click();
        await tap('btn-enter-cast-edit');
        await snap('17-identity');
        await tap('cast-tab-character');
        await snap('18-character');
        await tap('cast-tab-appearance');
        await snap('19-appearance');
        await tap('btn-cancel-cast');
        if (await page.getByRole('button', { name: '← 返回名册' }).isVisible().catch(() => false)) {
          await page.getByRole('button', { name: '← 返回名册' }).click();
        }
        await by('btn-edit-cast').last().click();
        await tap('btn-enter-cast-edit');
        await tap('cast-tab-relationships');
        await expect(by('cast-relationship')).toContainText('旧友');
        await expect(by('cast-relation-form')).toHaveCount(0);
        await snap('20-relationships');
        await tap('btn-new-rel');
        await expect(by('cast-relation-form')).toBeVisible();
        await close();
        await open('cast');
        await by('cast-dossier-item')
          .filter({ has: by('cast-portrait-img') })
          .getByTestId('btn-cast-portrait')
          .click();
        await expect(by('cast-portrait-img')).toBeVisible();
        await expect(by('cinema-portrait-framing')).toContainText('竖幅 · 近景');
        await snap('21-portrait');
        await close();
        await open('cinema');
        await expect(by('cinema-size')).toHaveValue('1792x1024');
        await expect(by('cinema-framing')).toHaveValue('wide');
        await snap('22-director');
        await tap('cinema-tab-locations');
        await snap('23-locations');
        await close();
        await by('btn-direct-shot').last().click();
        expect(
          await by('cinema-source-excerpt').evaluate((el) => el.scrollHeight - el.clientHeight),
        ).toBeLessThanOrEqual(1);
        await snap('24-shoot');
        await close();
        await tap('btn-retake-shot');
        await expect(by('cinema-shoot-panel').locator('img')).toBeVisible();
        await snap('25-retake');
        await fill('input-retake-note', '让船头那盏灯映在水里。');
        await fill('input-retake-note', '');
        await close();
        await open('gallery');
        await expect(by('cinema-gallery-shot')).toHaveCount(3);
        const photo = page
          .locator('[data-testid=cinema-gallery-shot][data-origin=scene-shot]')
          .first();
        await expect(photo.locator('img')).toBeVisible();
        const portraitTile = page.locator(
          '[data-testid=cinema-gallery-shot][data-origin=cast-portrait] img',
        );
        await expect(portraitTile).toBeVisible();
        expect(
          await portraitTile.evaluate((img) => {
            const frame = img.closest('.ub-cin-reel')!;
            const box = img.getBoundingClientRect(),
              group = frame.getBoundingClientRect();
            const next = frame.nextElementSibling?.getBoundingClientRect();
            return (
              box.bottom <= group.bottom + 1 &&
              box.left >= group.left - 1 &&
              box.right <= group.right + 1 &&
              (!next || box.right <= next.left || box.bottom <= next.top)
            );
          }),
        ).toBe(true);
        await snap('26-gallery');
        await photo.click();
        await expect(by('cinema-lightbox')).toHaveCSS('background-color', 'rgb(7, 11, 16)');
        await expect(by('cinema-lightbox-version')).toContainText('第 2 版');
        await expect(by('btn-copy-image')).toBeEnabled();
        await expect
          .poll(() =>
            by('cinema-lightbox')
              .locator('img')
              .evaluate((el: HTMLImageElement) => el.naturalWidth),
          )
          .toBe(1536);
        await snap('27-lightbox');
        await tap('btn-copy-image');
        await expect.poll(async () => (await clipboardBytes()).equals(retake)).toBe(true);
        if (theme === 'paper' && browserName === 'chromium') {
          const downloaded = page.waitForEvent('download');
          await tap('btn-export-image');
          expect(readFileSync(await (await downloaded).path()).equals(retake)).toBe(true);
        }
        await tap('btn-close-lightbox');
        await close();
        expect(prompts).toHaveLength(4);
        expect(images).toHaveLength(3);
      }
      await open('cinema');
      await tap('cinema-tab-locations');
      await by('btn-delete-location').first().click();
      await expect(by('cinema-location-item')).toHaveCount(1);
      await tap('btn-save-cinema');
      await expect(by('cinema-notice')).toContainText('已保存');
      await close();
      await open('recap');
      await by('recap-timeline-list').getByText('回到这里').last().click();
      await expect(by('theater-drawer')).toHaveCount(0);
      await expect(by('theater-turn').nth(1)).toBeInViewport();
      expect(problems).toEqual([]);
    },
  );
}
