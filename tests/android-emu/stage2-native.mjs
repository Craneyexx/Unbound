import assert from 'node:assert/strict';

const action = '我在渡口的青石阶下停步，问阿宁那枚铜钥匙的来历。';
const passage = '阿宁把铜钥匙还给了我。';
const choice = '先看钥匙上的刻痕，再问她何时见过这条船。';
const recap = '旧渡口起了雾。阿宁交还铜钥匙，沈青崖仍在等最后一班船。';
const draft = '  我沿着灯影向前。\n先不作声。  ';
const place = '雾中的旧渡口，青石阶下系着一条乌篷船';
const style = '青绿水墨，灯影映在江面';
const note = '把镜头移到岸边，保留渡口的雾。';

// Only the service boundary is simulated. These replies go through the app's native
// transport, parser, request logging and persistence, including a mixed pending turn.
export function stage2Reply(messages, lastAction) {
  if (lastAction === '冒雨冲向渡口拦截乌篷船') {
    return [
      '买渡的灯悬在檐下，连同半幅旧招牌，一并浸在薄薄的雨里。\n\n',
      '沈青崖站在石阶尽头，藏青粗布长衫的衣摆湿了一截。他抬了抬灯，示意我听。',
      '江面上传来一声轻响。最后一条缆绳落在了水里。',
    ];
  }
  if (lastAction === action) {
    return [
      '河上的雾忽然散开一线。沈青崖把灯举高，光擦过船头，照出一道几乎看不清的旧漆印。\n\n',
      passage + '\n\n',
      '“你看，”她轻声说，“这条船是不是来过这里？”\n\n',
      '远处响起一记水声。岸边的柳梢掠过灯笼，细碎的金光一路摇到石阶上。',
      '\n<UB_MEMORY_V1>\n{malformed_json',
    ];
  }
  const instruction = messages[0]?.content ?? '';
  if (/下一步行动/.test(instruction)) {
    return [JSON.stringify([choice, '请沈青崖把灯凑近些。'])];
  }
  if (/前情.*摘要/.test(instruction)) return [recap];
  return null;
}

// Serialize only the test actions into the WebView. Use the existing shared DOM helper
// for React change events and wait for actual UI state after async native operations.
export async function runStage2Native({ cdp, runCase, telemetry, captureAndroidScreen }) {
  const run = (fn, ...args) =>
    cdp.evalJs('(' + fn.toString() + ')(window.__ubE2e, ...' + JSON.stringify(args) + ')');
  const tap = (id, index = 0) => run((h, key, offset) => h.tap(key, offset), id, index);
  const fill = (id, value) => run((h, key, text) => h.fill(key, text), id, value);
  const open = (panel) => run((h, name) => h.openPanel(name), panel);
  const close = () => run((h) => h.closeSheet());
  const ready = (id) => run(async (h, key) => Boolean(await h.ready(key)), id);
  const waitText = (id, value) =>
    run(
      (h, key, text) =>
        h.waitFor(
          () => h.all(key).some((el) => el.textContent.includes(text)),
          15000,
          key + ' containing ' + text,
        ),
      id,
      value,
    );
  const waitFocused = (person) =>
    run(
      (h, name) =>
        h.waitFor(
          () => h.all('btn-deck-call-speaker')[0]?.getAttribute('data-speaker') === name,
          8000,
          'focused card: ' + name,
        ),
      person,
    );
  const loaded = (id, portrait = false) =>
    run(
      (h, key, vertical) =>
        h.waitFor(
          () => {
            const el = h.all(key)[0];
            const img = el?.tagName === 'IMG' ? el : el?.querySelector('img');
            return (
              img &&
              img.complete &&
              img.naturalWidth > 1 &&
              (vertical
                ? img.naturalHeight > img.naturalWidth
                : img.naturalWidth > img.naturalHeight)
            );
          },
          45000,
          'decoded ' + key,
        ),
      id,
      portrait,
    );
  const waitForShot = (count) =>
    run(async (h, n) => {
      await h.waitFor(
        () => !h.all('btn-close-sheet').length && h.all('turn-cinema-shot').length === n,
        45000,
        'native persisted scene shots: ' + n,
      );
      // Older frames may legitimately release their thumbnail when outside the viewport.
      const figure = h.all('turn-cinema-shot')[n - 1];
      figure.scrollIntoView({ block: 'nearest' });
      await h.waitFor(
        () => figure.querySelector('img')?.naturalWidth > 1,
        10000,
        'visible shot decoded',
      );
    }, count);

  await runCase(
    '11. Stage 2: Cast relationships, deck, draft-safe actions and explicit assistance',
    async () => {
      await tap('tab-theater');
      await ready('input-theater-action');
      assert.equal(
        await run((h) => h.all('btn-trigger-offline-sse').length),
        0,
        'Diagnostic button on stage',
      );
      const chatStart = telemetry.chatHits;
      await open('cast');
      await tap('btn-new-cast');
      await fill('input-cast-name', '阿宁');
      await fill('input-cast-role', '摆渡人');
      await tap('cast-tab-character');
      await fill('input-cast-personality', '沉着而细心');
      await fill('input-cast-voice', '说话轻缓，鲜少用长句');
      await fill('input-cast-goal', '等船归来');
      await fill('input-cast-knowledge', '只见过船上的漆印');
      await tap('cast-tab-appearance');
      await fill('input-cast-hair', '乌发垂肩');
      await fill('input-cast-eyes', '深褐');
      await fill('input-cast-build', '身形修长');
      await fill('input-cast-outfit', '石青短衫');
      await tap('cast-tab-relationships');
      await run(async (h) => {
        const select = await h.ready('select-rel-target');
        const target = Array.from(select.options).find((opt) => opt.textContent.includes('沈青崖'));
        if (!target?.value) throw new Error('No stable cast ID for relationship target');
        await h.fill('select-rel-target', target.value);
      });
      await fill('input-rel-label', '旧友');
      await fill('input-rel-note', '曾一起守过渡口');
      await tap('btn-add-rel');
      await tap('btn-add-cast');
      await waitText('cast-dossier-item', '阿宁');
      await close();
      await tap('btn-open-character-deck');
      await waitFocused('沈青崖');
      await tap('btn-deck-next');
      await waitFocused('阿宁');
      await tap('btn-deck-flip');
      await waitText('deck-card-back', '旧友');
      await tap('btn-deck-prev');
      await waitFocused('沈青崖');
      // Case 8 selected the same speaker. Restore ensemble narration first.
      await waitText('btn-deck-call-speaker', '恢复全员');
      await tap('btn-deck-call-speaker');
      await run((h) =>
        h.waitFor(
          () => h.all('speaker-chip-all')[0]?.classList.contains('is-active'),
          6000,
          'ensemble restored',
        ),
      );
      await tap('btn-open-character-deck');
      await waitFocused('沈青崖');
      await waitText('btn-deck-call-speaker', '点名接戏');
      await tap('btn-deck-call-speaker');
      await run((h) =>
        h.waitFor(
          () =>
            !h.all('character-deck-overlay').length &&
            h
              .all('speaker-chip')
              .some((b) => b.classList.contains('is-active') && b.textContent.includes('沈青崖')),
          6000,
          'return from deck with requested speaker',
        ),
      );
      assert.equal(
        telemetry.chatHits,
        chatStart,
        'Editing cast or selecting a speaker sent a request',
      );

      await fill('input-theater-action', action);
      await tap('btn-send-action');
      await waitText('theater-stage', passage);
      await ready('input-theater-action');
      await run((h) =>
        h.waitFor(() => !h.all('btn-abort-stream').length, 10000, 'story committed'),
      );
      assert.equal(
        telemetry.chatHits,
        chatStart + 1,
        'One player action should trigger one request',
      );
      for (const required of [
        '本轮指定主讲角色：沈青崖',
        '旧友',
        '说话轻缓',
        '石青短衫',
        '只见过船上的漆印',
        '安卓资料库测试',
      ]) {
        assert.ok(
          telemetry.lastChatPrompt.includes(required),
          'Missing cast detail in native payload: ' + required,
        );
      }
      const count = await run((h) => h.all('theater-turn').length);
      await fill('input-theater-action', draft);
      await tap('btn-toggle-suggestions');
      await tap('btn-ai-suggestions');
      await ready('btn-confirm-assist');
      assert.equal(telemetry.chatHits, chatStart + 1, 'Assist preview sent an unconfirmed request');
      await tap('btn-confirm-assist');
      await waitText('action-suggestion-chip', choice);
      assert.equal(telemetry.chatHits, chatStart + 2);
      assert.ok(
        telemetry.lastChatPrompt.includes(passage),
        'Contextual suggestions missed the latest turn',
      );
      assert.ok(
        !telemetry.lastChatPrompt.includes('先不作声。'),
        'Unsent draft leaked into AI suggestions',
      );
      await run(async (h, text) => {
        const chip = h.all('action-suggestion-chip').find((el) => el.textContent.includes(text));
        chip.click();
        await h.ready('draft-append-banner');
      }, choice);
      assert.equal(await run((h) => h.all('input-theater-action')[0].value), draft);
      await tap('btn-confirm-append-draft');
      const expected = draft + '\n' + choice;
      assert.equal(await run((h) => h.all('input-theater-action')[0].value), expected);
      await tap('tab-bookshelf');
      await ready('bookshelf-count');
      await tap('tab-theater');
      await run(
        (h, text) =>
          h.waitFor(
            () => h.all('input-theater-action')[0]?.value === text,
            8000,
            'exact whitespace draft restored',
          ),
        expected,
      );
      await open('recap');
      await tap('btn-polish-recap');
      await ready('btn-confirm-assist');
      assert.equal(telemetry.chatHits, chatStart + 2, 'Recap preview should be local');
      await tap('btn-confirm-assist');
      await waitText('polished-recap', recap);
      assert.equal(
        telemetry.chatHits,
        chatStart + 3,
        'Expected exactly one explicit recap request',
      );
      assert.ok(!telemetry.lastChatPrompt.includes('先不作声。'), 'Unsent draft leaked into recap');
      await close();
      assert.equal(
        await run((h) => h.all('theater-turn').length),
        count,
        'Auxiliary actions added story turns',
      );
      assert.equal(
        await run((h) => h.all('input-theater-action')[0].value),
        expected,
        'Recap overwrote draft',
      );
      await fill('input-theater-action', '');
      return 'two cast members, directed relationship, speaker prompt, draft restore, assist requests=2';
    },
  );

  await runCase(
    '12. Stage 2: Native location presets, retakes, portrait adoption and private files',
    async () => {
      const chatStart = telemetry.chatHits;
      const imageStart = telemetry.imageHits;
      const turns = await run((h) => h.all('theater-turn').length);
      const figures = await run((h) => h.all('turn-cinema-shot').length);
      assert.equal(figures, 1, 'Existing scene was lost on tab changes');
      await open('cinema');
      await fill('cinema-size', '1792x1024');
      await fill('cinema-framing', 'wide');
      await fill('cinema-scope', 'throughMoment');
      await fill('cinema-style', style);
      await tap('cinema-tab-locations');
      await fill('input-cinema-location', place);
      await tap('btn-add-location');
      await waitText('cinema-location-item', place);
      await tap('btn-save-cinema');
      await waitText('cinema-notice', '已保存');
      await close();
      await open('cinema');
      assert.equal(await run(async (h) => (await h.ready('cinema-size')).value), '1792x1024');
      await tap('cinema-tab-locations');
      await waitText('cinema-location-item', place);
      await close();
      await tap('btn-direct-shot', -1);
      await ready('btn-shoot');
      assert.equal(
        telemetry.imageHits,
        imageStart,
        'Editing settings or previewing a shot started generation',
      );
      await tap('btn-shoot');
      await waitForShot(figures + 1);
      assert.equal(telemetry.imageHits, imageStart + 1, 'Duplicate image request');
      const prompt = telemetry.lastImagePrompt;
      for (const requirement of [place, style, '远景', passage, '藏青粗布长衫', '石青短衫']) {
        assert.ok(prompt.includes(requirement), 'Missing scene direction: ' + requirement);
      }
      assert.equal(telemetry.imageSizes.at(-1), '1792x1024');
      assert.ok(!prompt.includes('<UB_MEMORY_V1>') && !prompt.includes('malformed_json'));
      const lastShot = () => run((h) => h.all('turn-cinema-shot').slice(-1)[0].dataset.shotId);
      const original = await lastShot();
      assert.ok(original);
      await tap('btn-retake-shot', -1);
      await fill('input-retake-note', note);
      assert.equal(telemetry.imageHits, imageStart + 1, 'Retake started without confirmation');
      await tap('btn-shoot');
      await waitForShot(figures + 1);
      await ready('btn-shot-next');
      assert.equal(telemetry.imageHits, imageStart + 2);
      assert.ok(
        telemetry.lastImagePrompt.includes(note) && telemetry.lastImagePrompt.includes(prompt),
      );
      await waitText('shot-version', '第 2 版');
      const retaken = await lastShot();
      assert.ok(retaken && retaken !== original, 'Retake did not append a distinct shot');
      await tap('btn-shot-next');
      await waitText('shot-version', '第 1 版');
      assert.equal(await lastShot(), original, 'Original version not reachable');
      await tap('btn-shot-prev');
      assert.equal(await lastShot(), retaken, 'Retake not reachable');

      await tap('btn-open-character-deck');
      await waitFocused('沈青崖');
      await tap('btn-deck-portrait');
      await ready('btn-shoot');
      assert.equal(telemetry.imageHits, imageStart + 2, 'Portrait opened with an implicit charge');
      await tap('btn-shoot');
      await loaded('cast-portrait-img', true);
      assert.equal(telemetry.imageHits, imageStart + 3);
      assert.equal(
        telemetry.imageSizes.at(-1),
        '1024x1792',
        'Portrait must not inherit the scene format',
      );
      assert.ok(
        telemetry.lastImagePrompt.includes('【景别】近景'),
        'Portrait inherited wide shot framing',
      );
      assert.ok(
        telemetry.lastImagePrompt.includes('乌黑高马尾') &&
          !telemetry.lastImagePrompt.includes('石青短衫'),
      );
      assert.ok(
        telemetry.imageAuthHeaders.every((header) => header === 'Bearer sk-android12-keystore-e2e'),
      );
      await tap('btn-adopt-portrait');
      await run((h) =>
        h.waitFor(() => !h.all('btn-adopt-portrait').length, 8000, 'portrait adopted'),
      );
      await close();
      await tap('btn-open-character-deck');
      await loaded('deck-portrait-img', true);
      await tap('btn-close-deck');
      assert.equal(telemetry.chatHits, chatStart, 'Director unexpectedly generated story text');
      assert.equal(await run((h) => h.all('theater-turn').length), turns);

      // Observe real Android SQLite and Directory.Data after using the UI. Read-only SQL
      // checks the saved state independently of React; only synthetic fixture data is used.
      const proof = await run(
        async (_h, base, variant) => {
          const query = async (statement, values) =>
            (
              await window.Capacitor.nativePromise('CapacitorSQLite', 'query', {
                database: 'unbound_story_db',
                statement,
                values,
                readonly: false,
                isSQL92: true,
              })
            ).values;
          const load = async (collection) =>
            (await query('SELECT payload FROM ub_records WHERE collection = ?', [collection])).map(
              (row) => JSON.parse(row.payload),
            );
          const sessions = await load('theater_sessions');
          const shots = await load('cinema_shots');
          const first = shots.find((item) => item.id === base);
          const second = shots.find((item) => item.id === variant);
          const child = sessions.find((item) => item.id === first?.sessionId);
          const parent = sessions.find((item) => item.id === child?.parentSessionId);
          const man = child?.castDossiers?.find((person) => person.name === '沈青崖');
          const woman = child?.castDossiers?.find((person) => person.name === '阿宁');
          const portrait = shots.find((item) => item.filePath === man?.portraitFilePath);
          if (!first || !second || !child || !parent || !man || !woman || !portrait) {
            throw new Error('Missing persisted branch, cast or shot metadata after adoption');
          }
          for (const shot of [first, second, portrait]) {
            const file = await window.Capacitor.nativePromise('Filesystem', 'stat', {
              directory: 'DATA',
              path: 'unbound/' + shot.filePath,
            });
            if (!file.size || Number(file.size) !== shot.byteSize)
              throw new Error('Original image file mismatch');
          }
          const secrets = await query(
            'SELECT COUNT(*) AS hits FROM ub_records WHERE instr(payload, ?) > 0',
            ['sk-android12-keystore-e2e'],
          );
          return {
            noSecrets: Number(secrets[0].hits) === 0,
            parentUnchanged:
              !parent.castDossiers?.length && !parent.cinemaConfig?.locations?.length,
            linked: woman.relationships.some(
              (rel) => rel.targetCastId === man.id && rel.label === '旧友',
            ),
            adopted: portrait.origin === 'cast-portrait' && portrait.targetCastIds.includes(man.id),
            isolated:
              first.turnId === second.turnId &&
              first.filePath !== second.filePath &&
              first.byteSize !== second.byteSize &&
              second.composition?.retakeOf === first.id &&
              second.sessionId === child.id,
            storyTurns: child.messages.length,
          };
        },
        original,
        retaken,
      );
      assert.deepEqual(proof, {
        noSecrets: true,
        parentUnchanged: true,
        linked: true,
        adopted: true,
        isolated: true,
        storyTurns: turns,
      });
      return 'SQLite branches isolated, KeyStore only, Directory.Data originals=3, retake=2/2, portrait adopted';
    },
  );

  await runCase('13. Stage 2: Paper and Ink Night native WebView visual matrix', async () => {
    const before = [telemetry.chatHits, telemetry.imageHits];
    const inventory = [];
    for (const theme of ['paper', 'ink-night']) {
      await tap('tab-settings');
      await tap('settings-appearance');
      await tap(theme === 'paper' ? 'btn-theme-paper' : 'btn-theme-ink');
      await run(
        (h, key) =>
          h.waitFor(() => document.documentElement.dataset.theme === key, 5000, 'apply ' + key),
        theme,
      );
      await tap('tab-theater');
      await ready('input-theater-action');
      await waitText('theater-stage', passage);
      await ready('btn-shot-next');

      const snap = async (view, marker, jumpTo = '') => {
        await ready(marker);
        const layout = await run(async (h, target) => {
          if (target)
            (await h.ready(target, -1)).scrollIntoView({ block: 'start', inline: 'nearest' });
          const dialog =
            document.querySelector('.ub-cin-lightbox') ||
            document.querySelector('[role="dialog"][aria-modal="true"]');
          const root =
            dialog ||
            document.querySelector('.ub-main-theater') ||
            document.querySelector('[data-testid="request-log-center"]') ||
            document.querySelector('main') ||
            document.body;
          // A wall-clock delay can end before WebView 91 presents the first animation frame.
          // Wait for the rendered sheet/card and its finite transitions, then let Android present it.
          await document.fonts.ready;
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          await frame();
          await h.waitFor(
            () =>
              !root.getAnimations({ subtree: true }).some(
                (a) =>
                  (a.pending || a.playState === 'running') &&
                  a.effect?.getComputedTiming().endTime !== Infinity,
              ),
            8000,
            'sheet or card animation to settle',
          );
          await frame();
          await frame();
          await h.sleep(240);
          const body = root.querySelector('.st-sheet-body') || root;
          const rect = root.getBoundingClientRect();
          const failures = [];
          if (!dialog && root.matches('.ub-main-theater')) {
            const voices = root.querySelector('.st-voices');
            const names = h.all('speaker-chip');
            if (!voices || names.length !== 2) failures.push('missing speaker controls');
            else {
              const strip = voices.getBoundingClientRect();
              for (const chip of names) {
                const text = document.createRange();
                text.selectNodeContents(chip);
                const label = text.getBoundingClientRect();
                if (label.left < strip.left - 1 || label.right > strip.right + 1)
                  failures.push('partly hidden speaker name');
              }
            }
          }
          const confirm = body.querySelector(
            '[data-testid="btn-confirm-memory-repair"],[data-testid="btn-confirm-assist"]',
          );
          if (confirm) {
            const bounds = confirm.getBoundingClientRect();
            if (
              bounds.top < body.getBoundingClientRect().top - 1 ||
              bounds.bottom > body.getBoundingClientRect().bottom + 1
            )
              failures.push('confirmation offscreen');
          }
          const grid = h.all('motif-grid')[0];
          if (
            grid &&
            new Set(
              Array.from(grid.querySelectorAll('button'), (n) =>
                Math.round(n.getBoundingClientRect().top),
              ),
            ).size !== 2
          )
            failures.push('motif grid');
          if (
            root.matches('.ub-cin-lightbox,.ub-hand,.st-sheet') &&
            (getComputedStyle(root).opacity !== '1' ||
              !getComputedStyle(root).backgroundColor.startsWith('rgb('))
          )
            failures.push('translucent panel');
          if (root.matches('.st-sheet') && getComputedStyle(root).transform !== 'none')
            failures.push('unfinished entrance');
          const quote = h.all('cinema-source-excerpt')[0];
          if (quote && quote.scrollHeight - quote.clientHeight > 1) failures.push('cropped quote');
          for (const img of root.querySelectorAll('.ub-cin-reel img')) {
            const reel = img.closest('.ub-cin-reel');
            const box = img.getBoundingClientRect(),
              group = reel.getBoundingClientRect();
            const next = reel.nextElementSibling?.getBoundingClientRect();
            if (
              box.bottom > group.bottom + 1 ||
              box.left < group.left - 1 ||
              box.right > group.right + 1 ||
              (next && box.right > next.left + 1 && box.bottom > next.top + 1)
            )
              failures.push('image overflows gallery section');
          }
          const smallFields = Array.from(
            body.querySelectorAll(
              'textarea,input:not([type]),input[type="text"],input[type="search"],input[type="number"]',
            ),
          ).filter(
            (el) => el.getClientRects().length && parseFloat(getComputedStyle(el).fontSize) < 16,
          );
          return {
            failures,
            theme: document.documentElement.dataset.theme,
            overflow: body.scrollWidth - body.clientWidth,
            inFrame:
              !dialog ||
              (rect.left >= -1 &&
                rect.right <= innerWidth + 1 &&
                rect.top >= -1 &&
                rect.bottom <= innerHeight + 1),
            smallFields: smallFields.map((node) => node.dataset.testid || node.tagName),
          };
        }, jumpTo);
        const file = '13-stage2-' + theme + '-' + view + '.png';
        captureAndroidScreen(file);
        inventory.push(file);
        assert.equal(layout.theme, theme, file + ': theme changed while inspecting a panel');
        assert.ok(layout.inFrame, file + ': dialog exceeds the viewport');
        assert.ok(
          layout.overflow <= 1,
          file + ': horizontal overflow of ' + layout.overflow + 'px',
        );
        assert.deepEqual(layout.smallFields, [], file + ': small mobile text fields');
        assert.deepEqual(layout.failures, [], file + ': polish regression');
      };

      await snap('stage', 'theater-stage', 'theater-turn');
      await tap('btn-toggle-suggestions');
      await snap('actions', 'action-suggestion-chip');
      await tap('btn-ai-suggestions');
      await snap('ai-preview', 'btn-confirm-assist');
      await close();
      if (await run((h) => Boolean(h.all('action-suggestion-chip').length)))
        await tap('btn-toggle-suggestions');
      await tap('btn-turn-more', -1);
      await snap('turn-tools', 'btn-fork-turn');
      await tap('btn-edit-turn');
      await snap('edit', 'btn-close-sheet');
      await close();
      await tap('btn-open-theater-drawer');
      await snap('menu', 'drawer-tab-memory');
      await tap('drawer-tab-visual');
      await tap('btn-toggle-visual-details');
      await snap('typography', 'btn-density-comfortable');
      await close();
      await open('mode');
      await snap('mode', 'toggle-pure-tavern');
      await ready('fate-last-result');
      await close();
      await open('session');
      await waitText('session-var-pill', 'emu_scene=夜雨渡口');
      await snap('variables', 'session-vars-section');
      await close();
      await open('bank');
      await waitText('databank-item', '安卓资料库测试');
      await snap('bank', 'data-bank-section');
      await close();
      await tap('btn-open-branches');
      await tap('btn-toggle-branch-diff');
      await waitText('branch-diff-panel', '铜钥匙 → 阿宁');
      await waitText('branch-diff-panel', '铜钥匙 → 我');
      await snap('branches', 'branch-diff-panel');
      await close();
      await open('memory');
      await waitText('memory-fact-item', passage);
      await snap('memory', 'memory-pending-item');
      await tap('btn-preview-memory-repair', -1);
      await waitText('memory-repair-preview', passage);
      await snap('repair-preview', 'memory-repair-preview');
      await close();
      await open('recap');
      await waitText('polished-recap', recap);
      await snap('recap', 'recap-timeline-list');
      await tap('btn-polish-recap');
      await snap('recap-preview', 'assist-preview');
      await close();
      await tap('btn-open-theater-drawer');
      await tap('btn-menu-open-log-center');
      await ready('request-log-center');
      await ready('request-log-item');
      const logs = await run((h) => {
        const options = h.all('request-log-item');
        const latest = options.find((row) => row.textContent.includes('续写'));
        if (!latest) throw new Error('No story request found in this branch');
        latest.click();
        return options.length;
      });
      assert.ok(logs >= 4, 'Reopened branch missing requests after assisted actions');
      await waitText('bank-hits-section', '安卓资料库测试');
      await waitText('request-payload', action);
      const payload = await run((h) => h.all('request-payload')[0].textContent);
      assert.ok(!payload.includes('sk-android12-keystore-e2e'), 'Credential in request log');
      await snap('requests', 'request-log-center');
      await run((h) => h.clickTab('剧场'));

      await tap('btn-open-character-deck');
      await loaded('deck-portrait-img', true);
      await snap('deck', 'deck-focused-detail');
      await tap('btn-deck-next');
      await tap('btn-deck-flip');
      await waitText('deck-card-back', '旧友');
      await snap('deck-back', 'deck-card-back');
      assert.ok(
        await run((h) => h.all('deck-fan-card').some((el) => el.dataset.offset === '-1')),
        'First card should be left of the second',
      );
      await run(async (h) => {
        const back = h.all('deck-card-back')[0];
        if (back.scrollHeight > back.clientHeight + 1) {
          await h.ready('deck-back-more');
          back.scrollTop = back.scrollHeight;
          await h.waitFor(
            () => !h.all('deck-back-more').length,
            5000,
            'hide hint at bottom of card',
          );
        }
        const fields = back.querySelectorAll('dd');
        if (
          fields.length &&
          fields[fields.length - 1].getBoundingClientRect().bottom >
            back.getBoundingClientRect().bottom + 1
        )
          throw new Error('Last relationship cannot be reached');
      });
      await tap('btn-close-deck');
      await open('cast');
      await loaded('cast-portrait-img', true);
      await snap('cast', 'cast-dossier-item');
      await tap('btn-edit-cast', 1);
      assert.equal(await run(async (h) => (await h.ready('input-cast-name')).value), '阿宁');
      await snap('identity', 'input-cast-role');
      await tap('cast-tab-character');
      await snap('character', 'input-cast-voice');
      await tap('cast-tab-appearance');
      await snap('appearance', 'input-cast-hair');
      await tap('cast-tab-relationships');
      await waitText('cast-relationship', '旧友');
      await snap('relationships', 'cast-relationship');
      assert.equal(await run((h) => h.all('cast-relation-form').length), 0);
      await close();

      await open('cast');
      await tap('btn-cast-portrait');
      await loaded('cast-portrait-img', true);
      await snap('portrait', 'btn-shoot');
      await close();
      await open('cinema');
      await snap('director', 'cinema-scope');
      await tap('cinema-tab-locations');
      await waitText('cinema-location-item', place);
      await snap('locations', 'cinema-location-item');
      await close();
      await tap('btn-direct-shot', -1);
      await snap('shoot', 'btn-shoot');
      await close();
      await tap('btn-retake-shot', -1);
      await fill('input-retake-note', note);
      await snap('retake', 'input-retake-note');
      await tap('btn-cinema-settings');
      await tap('btn-return-to-shoot');
      assert.equal(await run(async (h) => (await h.ready('input-retake-note')).value), note);
      await fill('input-retake-note', '');
      await close();
      await open('gallery');
      await run((h) =>
        h.waitFor(
          () =>
            h
              .all('cinema-gallery-shot')
              .some(
                (b) =>
                  b.dataset.origin === 'scene-shot' && b.querySelector('img')?.naturalWidth > 1,
              ),
          15000,
          'decoded gallery scene thumbnail',
        ),
      );
      await snap('gallery', 'cinema-gallery-shot');
      await run((h) =>
        h
          .all('cinema-gallery-shot')
          .find((b) => b.dataset.origin === 'scene-shot')
          .click(),
      );
      await loaded('cinema-lightbox');
      await ready('btn-export-image');
      await snap('lightbox', 'btn-copy-image');
      await waitText('cinema-lightbox-version', '第 2 版');
      await tap('btn-close-lightbox');
      await ready('cinema-gallery-section');
      await close();
    }
    assert.deepEqual(
      [telemetry.chatHits, telemetry.imageHits],
      before,
      'Inspecting sheets repeated a paid action',
    );
    return (
      inventory.length +
      ' native screenshots, no repeated requests, no horizontal spill or small inputs'
    );
  });
}
