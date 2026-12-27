import assert from 'node:assert/strict';
import {
  portraitCard,
  lore,
  rules,
  reply,
  bankText,
  sample,
  traceSample,
  textBook,
} from './fixtures.mjs';

// The same walk through the public UI on desktop, a phone viewport and the real
// Android WebView. No database seeds, direct app state access or CSS overrides.
function commands() {
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  // A background WebKit window can defer a second rAF even after rendering
  // the new editor. The state checks below own readiness, not this frame hint.
  let deferredFrames = 0;
  function paint() {
    return new Promise((resolve) => {
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          clearTimeout(timer);
          resolve(true);
        });
      });
      const timer = setTimeout(() => {
        cancelAnimationFrame(frame);
        deferredFrames++;
        resolve(false);
      }, 160);
    });
  }
  const all = (id) => Array.from(document.querySelectorAll('[data-testid="' + id + '"]'));
  const visible = (el) => el && el.getClientRects().length > 0;
  const scope = () =>
    document.querySelector('.wk-shade:not([aria-hidden]) .wk-sheet') ||
    document.querySelector('.wk-hub');
  async function until(predicate, description) {
    const end = Date.now() + 20000;
    do {
      const value = predicate();
      if (value) return value;
      await delay(55);
    } while (Date.now() < end);
    throw new Error(
      description +
        ' · ' +
        (scope()?.textContent || document.body.textContent).trim().slice(0, 330),
    );
  }
  function ready(id, which = 0) {
    return until(
      () => {
        const list = all(id).filter(visible);
        const el =
          typeof which === 'string'
            ? list.find((b) => b.textContent.includes(which))
            : list[which < 0 ? list.length + which : which];
        return el && !el.matches(':disabled') && el.getAttribute('aria-disabled') !== 'true' && el;
      },
      'expected ' + id + ' / ' + which,
    );
  }
  async function tap(id, which) {
    if (id.startsWith('tab-') && !all(id).some(visible)) {
      const backLobby = all('btn-theater-back-lobby').find(visible);
      if (backLobby) {
        backLobby.click();
        await paint();
      }
    }
    const el = await ready(id, which);
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    el.click();
    await paint();
    if (id === 'tab-theater') {
      const continueLead = all('btn-lobby-continue-lead').find(visible);
      if (continueLead) {
        continueLead.click();
        await paint();
      }
    }
    if (id === 'tab-tavern') {
      const listToggle = await ready('workshop-view-list');
      if (listToggle.getAttribute('aria-pressed') !== 'true') {
        listToggle.click();
        await paint();
      }
    }
  }
  async function fill(id, text) {
    const el = await ready(id);
    const proto =
      el.tagName === 'INPUT'
        ? HTMLInputElement.prototype
        : el.tagName === 'SELECT'
          ? HTMLSelectElement.prototype
          : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await paint();
    if (el.value !== text) throw new Error('value did not persist in ' + id);
  }
  let data = [];
  return {
    tap,
    fill,
    async ready(id) {
      await ready(id);
    },
    async visible(id) {
      return all(id).some(visible);
    },
    async gone(id) {
      await until(() => !all(id).length, 'dismiss ' + id);
    },
    async text(id, value) {
      await until(
        () => all(id).some((el) => el.textContent.includes(value)),
        id + ' to include ' + value,
      );
    },
    async contains(id, value) {
      return all(id).some((el) => el.textContent.includes(value));
    },
    async title(id, value) {
      await until(() => all(id).some((el) => el.value === value), id + ' value ' + value);
    },
    async option(id, text) {
      const el = await ready(id);
      const option = Array.from(el.options).find((row) => row.textContent.includes(text));
      if (!option) throw new Error(id + ' option ' + text + ' missing');
      await fill(id, option.value);
    },
    async clickInside(selector) {
      const elem = await until(() => scope()?.querySelector(selector), 'find ' + selector);
      elem.click();
      await paint();
    },
    async exportNote(title) {
      const item = await ready('tavern-bank-item', title);
      item.querySelector('[data-testid=export-bank]').click();
      await paint();
    },
    async setTheme(theme) {
      await tap('tab-settings');
      await tap('settings-appearance');
      await tap(theme === 'paper' ? 'btn-theme-paper' : 'btn-theme-ink');
      await until(() => document.documentElement.dataset.theme === theme, 'theme ' + theme);
      await tap('tab-tavern');
      await ready('new-card');
    },
    append(part) {
      data.push(part);
    },
    async file(id, name, type) {
      const el = await until(() => all(id).find((el) => !el.disabled), id);
      const parts = data.map((part) => Uint8Array.from(atob(part), (c) => c.charCodeAt(0)));
      data = [];
      const dt = new DataTransfer();
      dt.items.add(new File(parts, name, { type }));
      el.files = dt.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      await paint();
    },
    async read() {
      await until(() => document.body.innerText.includes('潮生簿'), 'TXT in shelf');
      const button = await until(
        () =>
          all('btn-open-book').find((b) =>
            b.closest('[data-testid=book-card]')?.textContent.includes('潮生簿'),
          ),
        'open imported TXT',
      );
      button.click();
      const receipt = await ready('txt-reader-content');
      await until(
        () => receipt.scrollHeight > 1800 && receipt.textContent.includes('潮汐簿'),
        'long TXT receipt',
      );
      receipt.scrollTop = 930;
      await delay(850);
      document.querySelector('[aria-label="返回书架"]').click();
      await ready('tab-tavern');
    },
    async settle(name, anchor) {
      await until(() => scope() && !document.querySelector('.wk-notice'), 'page ready, no toast');
      await document.fonts.ready;
      const surface = scope();
      await until(
        () =>
          Array.from(surface.querySelectorAll('img')).every(
            (img) =>
              (img.loading === 'lazy' && !visible(img)) || (img.complete && img.naturalWidth > 0),
          ),
        'decoded artwork',
      );
      const scroll = surface.querySelector('.wk-body') || surface.closest('main');
      if (scroll) scroll.scrollTop = 0;
      if (anchor) {
        const el = surface.querySelector(anchor);
        if (!el) throw new Error('missing anchor ' + anchor);
        el.scrollIntoView({ block: 'start', inline: 'nearest' });
      }
      await paint();
      await delay(165);
      const active = Array.from(
        surface.querySelectorAll('input:not([type=hidden]),textarea,select'),
      ).filter(visible);
      const small =
        innerWidth <= 600
          ? active
              .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
              .map((el) => el.dataset.testid || el.tagName)
          : [];
      const spill = [
        document.documentElement,
        surface,
        scroll,
        ...surface.querySelectorAll('.wk-footer,.wk-sheet-header,.wk-toolbar,.wk-shelves'),
      ]
        .filter((el) => el && el.scrollWidth > el.clientWidth + 2)
        .map((el) => [el.className, el.scrollWidth, el.clientWidth]);
      const footer = surface.querySelector('.wk-footer')?.getBoundingClientRect();
      if (name === '10-order') {
        const arrows = Array.from(
          surface.querySelectorAll('[data-testid=preset-prompt-row] [data-testid^="down-"]'),
          (button) => button.getBoundingClientRect().left,
        );
        if (arrows.length < 2 || Math.max(...arrows) - Math.min(...arrows) >= 1)
          throw new Error('Prompt and slot arrows must align at ' + innerWidth + ': ' + arrows);
      }
      if (name === '24-rule') {
        const replace = surface
          .querySelector('[data-testid=input-regex-replace]')
          .getBoundingClientRect();
        const trim = surface
          .querySelector('[data-testid=input-regex-trim]')
          .getBoundingClientRect();
        if (innerWidth <= 560 ? trim.top < replace.bottom : trim.left < replace.right)
          throw new Error('Replacement and trim fields in the wrong layout at ' + innerWidth);
      }
      const errors = [...surface.querySelectorAll('[role=alert]')]
        .filter(visible)
        .map((e) => e.textContent);
      if (errors.length) throw new Error(name + ': ' + errors.join(' '));
      return {
        name,
        theme: document.documentElement.dataset.theme,
        width: innerWidth,
        height: innerHeight,
        small,
        spill,
        deferredFrames,
        footer: footer ? footer.bottom : 0,
      };
    },
  };
}

export async function workshopDriver(evaluate) {
  await evaluate('window.__visitWorkshop=(' + commands.toString() + ')();true');
  const step = (method, ...args) =>
    evaluate('window.__visitWorkshop.' + method + '(...' + JSON.stringify(args) + ')');
  const tap = (id, which = 0) => step('tap', id, which);
  const text = (id, value) => step('text', id, value);
  const fill = (id, value) => step('fill', id, value);
  const close = () => tap('close-workshop-sheet', -1);
  const file = async (id, name, type, bytes) => {
    const buf = Buffer.isBuffer(bytes)
      ? bytes
      : Buffer.from(typeof bytes === 'string' ? bytes : JSON.stringify(bytes));
    // Keep CDP messages small on older WebView builds. No product file limit.
    for (let i = 0; i < buf.length; i += 98304)
      await step('append', buf.subarray(i, i + 98304).toString('base64'));
    await step('file', id, name, type);
  };
  const json = (shelf, name, value) =>
    file('input-import-' + shelf, name + '.json', 'application/json', value);
  return { step, tap, text, fill, close, file, json };
}

export async function reviewEmptyWorkshop({ step }, shoot) {
  const empty = [];
  for (const theme of ['paper', 'ink-night']) {
    await step('setTheme', theme);
    await step('text', 'tavern-workshop', '还没有角色卡');
    const state = await step('settle', '00-welcome');
    assert.equal(state.theme, theme);
    assert.deepEqual(state.spill, []);
    assert.deepEqual(state.small, []);
    await shoot(theme + '-00-welcome', state);
    empty.push(state);
  }
  return empty;
}

export async function seedWorkshop(driver) {
  const { step, tap, text, fill, close, file, json } = driver;
  await tap('tab-bookshelf');
  await file('input-import-book', '潮生簿.txt', 'text/plain', textBook);
  await step('read');
  await tap('tab-tavern');
  await step('ready', 'new-card');
  await json('card', '温禾', {
    name: '温禾',
    description: '留在镇上的修伞人。',
    first_mes: '伞下总能避一阵雨。',
  });
  await text('tavern-card-item', '温禾');
  await json('card', '南汀来客', {
    spec: 'chara_card_v2',
    data: { name: '南汀来客', description: '街角的旅店住客。', first_mes: '我见过那班船。' },
  });
  await text('tavern-card-item', '南汀来客');
  await file('input-import-card', '沈青崖.png', 'image/png', portraitCard());
  await text('tavern-card-item', '沈青崖');
  await tap('show-card', '沈青崖');
  await tap('card-view-greeting');
  await tap('greeting-1');
  await text('greeting-preview', '沈青崖递来一把铜钥匙');
  await tap('open-card-greeting');
  await text('theater-stage', '替我收好');
  await tap('tab-tavern');
  await tap('workshop-vars');
  await tap('new-variable');
  await fill('var-key', '河名');
  await fill('var-value', '南汀');
  await tap('save-variable');
  await step('ready', 'new-variable');
  await close();
  await tap('workshop-worldbook');
  await json('worldbook', '南汀水志', lore);
  await text('tavern-wb-item', '南汀水志');
  await tap('workshop-regex');
  await json('regex', '对白排印', rules);
  await text('tavern-regex-item', '整理引语');
  await tap('workshop-qr');
  await json('qr', '渡口小事', reply);
  await text('tavern-qr-set', '渡口小事');
  await tap('workshop-bank');
  await file('input-import-bank', '南汀航路.md', 'text/markdown', bankText);
  await fill('bank-tags', '渡口、航路');
  await tap('bank-scope-session');
  await step('option', 'bank-session', '沈青崖');
  await tap('save-bank');
  await text('tavern-bank-item', '南汀航路');
  await tap('new-bank');
  await fill('bank-title', '一枚水纹印章');
  await fill('bank-content', '印章呈鱼形，木柄上缠着白线。');
  await fill('bank-tags', '旧物');
  await tap('save-bank');
  await text('tavern-bank-item', '水纹印章');
}

export async function reviewWorkshop(driver, shoot) {
  const { step, tap, text, fill, close } = driver;
  const inventory = [];
  for (const theme of ['paper', 'ink-night']) {
    const snap = async (name, anchor) => {
      const state = await step('settle', name, anchor);
      assert.equal(state.theme, theme, name);
      await shoot(theme + '-' + name, state);
      inventory.push(state);
    };
    await step('setTheme', theme);
    await text('tavern-card-item', '沈青崖');
    await snap('01-gallery');
    await tap('show-card', '沈青崖');
    await snap('02-profile');
    await tap('card-view-greeting');
    await tap('greeting-1');
    await snap('03-openings');
    await tap('card-view-inside');
    await step('clickInside', 'details summary');
    await snap('04-embedded');
    await tap('edit-card');
    await tap('card-edit-portrait');
    await snap('05-card-edit');
    await tap('card-edit-bio');
    await snap('06-card-bio');
    await tap('card-edit-opening');
    await snap('07-card-opening');
    await close();
    await tap('export-card');
    await snap('08-export');
    await close();
    await close();
    await tap('workshop-preset');
    await snap('09-presets');
    await tap('btn-expand-preset-unbound-default-preset');
    await snap('10-order');
    await tap('btn-edit-prompt-main');
    await snap('11-prompt');
    await close();
    await tap('preset-sampling');
    await snap('12-sampling');
    await close();
    await tap('preset-view-preview');
    const compact = await step('visible', 'scan-options');
    if (compact) await tap('scan-options');
    await step('option', 'scan-card', '沈青崖');
    if (compact) await tap('scan-options');
    await fill('scan-dialogue', sample);
    await text('scan-messages', '船才靠岸');
    await snap('13-prompt-preview');
    await close();
    await tap('workshop-worldbook');
    await snap('14-worldbooks');
    await tap('btn-expand-wb', '南汀水志');
    await snap('15-entries');
    await tap('edit-entry', '渡口暗号');
    await snap('16-entry');
    await tap('entry-view-trigger');
    await snap('17-trigger');
    await tap('entry-view-position');
    await snap('18-position');
    await close();
    await tap('world-view-scan');
    await fill('scan-dialogue', sample);
    await text('scan-hit', '船才靠岸');
    await snap('19-scan');
    await step('clickInside', '[data-testid=scan-misses] summary');
    await snap('20-evidence', '.wk-trial-out');
    await close();
    await tap('distill-canon');
    await step('option', 'distill-select', '潮生簿');
    await snap('21-waterline');
    await tap('distill-preview');
    await text('distill-result', '沈青崖');
    assert.equal(await step('contains', 'distill-result', '未来篇章'), false);
    await snap('22-distill');
    await close();
    await tap('confirm-workshop');
    await tap('workshop-regex');
    await snap('23-rules');
    await tap('edit-regex', '整理引语');
    await snap('24-rule');
    await tap('regex-edit-scope');
    await snap('25-scope');
    await close();
    await tap('open-trace');
    await fill('input-regex-test-sample', traceSample);
    await text('regex-trace-result', '“那艘船要回来了。”');
    await snap('26-trace');
    await snap('27-diff', '[data-testid=regex-trace-result]');
    await tap('workshop-qr');
    await snap('28-replies');
    await tap('edit-qr');
    await step('clickInside', '.wk-pills button');
    await snap('29-reply-edit');
    await close();
    await tap('workshop-bank');
    await text('tavern-bank-item', '南汀航路');
    await snap('30-bank');
    await tap('edit-bank', '南汀航路');
    await snap('31-note');
    await close();
    await tap('open-recall');
    await step('option', 'recall-session', '沈青崖');
    await fill('recall-query', '南汀渡口');
    await text('bank-hit', '掌舵人');
    await snap('32-recall');
    await close();
    await tap('workshop-vars');
    await snap('33-variables');
    await step('clickInside', '.wk-var');
    await snap('34-variable-edit');
    await close();
    await tap('workshop-card');
    await fill('search-card', '未收录卡片');
    await snap('35-empty');
    await fill('search-card', '');
    await tap('workshop-bank');
    await step('exportNote', '南汀航路');
    await tap('export-format-md');
    await step('clickInside', 'details summary');
    await snap('36-markdown');
    await close();
  }
  assert.equal(inventory.length, 72);
  for (const item of inventory) {
    assert.deepEqual(
      item.spill,
      [],
      item.name + ' horizontal overflow ' + JSON.stringify(item.spill),
    );
    assert.deepEqual(
      item.small,
      [],
      item.name + ' undersized inputs ' + JSON.stringify(item.small),
    );
    assert.ok(item.footer <= item.height + 2, item.name + ' footer outside viewport');
  }
  return inventory;
}
