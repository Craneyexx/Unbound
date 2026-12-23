import assert from 'node:assert/strict';
import { workshopDriver } from '../workshop/visit.mjs';
import { makeSample } from './fixtures.mjs';

// Installed afresh after each real reload. Drives public controls and observes
// rendered geometry only. The same assertions run inside Android WebView 91.
function commands({format, title}) {
  const by = id => document.querySelector('[data-testid="' + id + '"]');
  const txt = format === 'txt';
  const scroller = () => by(txt ? 'txt-reader-content' : 'epub-receipt-scroll');
  const section = i => scroller()?.querySelector('[data-section-index="' + i + '"]');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const wait = async (predicate, action) => {
    const until = performance.now() + 25000;
    do {
      const found = predicate();
      if (found) return found;
      await sleep(35);
    } while (performance.now() < until);
    throw new Error(action + ' · ' + (by('reader-footer-bar')?.textContent || 'shelf'));
  };
  function hasText(i) {
    const node = section(i);
    if (!node || node.clientHeight < 1800) return false;
    if (txt) return node.querySelectorAll('p').length === 73;
    const doc = node.querySelector('iframe')?.contentDocument;
    const img = doc?.querySelector('img');
    return img?.complete && img.naturalWidth === 480 && doc.querySelectorAll('.line').length === 72;
  }
  function bookButton() {
    const cards = document.querySelectorAll('[data-testid="book-card"]');
    return Array.from(cards).find(card => card.textContent.includes(title))
      ?.querySelector('[data-testid="btn-open-book"]');
  }
  return {
    async open() {
      const button = await wait(bookButton, 'book not on shelf');
      button.scrollIntoView({ block:'center' });
      button.click();
    },
    async close() {
      const button = await wait(() => document.querySelector('[aria-label="返回书架"]'), 'back');
      button.click();
      await wait(bookButton, 'back to shelf');
    },
    async ready(i) {
      await wait(() => hasText(i), 'expected complete chapter ' + (i + 1));
      const frame = section(i).querySelector('iframe');
      if (!frame) return null;
      const doc = frame.contentDocument;
      const style = selector => doc.defaultView.getComputedStyle(doc.querySelector(selector));
      return {
        heading: style('h1').textAlign, note: style('.note').textAlign,
        indent: parseFloat(style('.line').textIndent),
        image: doc.querySelector('img').naturalWidth,
        overflow: doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
      };
    },
    async settle() {
      await document.fonts.ready;
      await sleep(340); // include the transition and the Android presentation pass
      if (document.documentElement.scrollWidth > innerWidth + 1 || scroller().scrollWidth > scroller().clientWidth + 1)
        throw new Error('reader overflows');
      return by('book-reader-view').dataset.readerTheme;
    },
    async scroll(target) {
      const viewport = scroller();
      const start = performance.now();
      let steps = 0;
      const top = () => viewport.getBoundingClientRect().top;
      for (let i = 1; i <= target; i++) {
        await wait(() => hasText(i), 'chapter did not append: ' + i);
        // Move several screens per gesture, skipping animation. Every boundary
        // crosses the reader's real scroll threshold and loads its successor.
        const next = section(i);
        const to = next.getBoundingClientRect().top - top() + viewport.scrollTop;
        const begin = viewport.scrollTop;
        for (let j = 1; j <= 4; j++) {
          viewport.scrollTop = begin + (to - begin) * j / 4;
          steps++;
          await sleep(20);
        }
        viewport.scrollTop = viewport.scrollHeight;
        await wait(() => hasText(i + 1), 'continuous scroll at ' + i);
      }
      const focus = section(target);
      const gap = focus.getBoundingClientRect().top - top();
      viewport.scrollTop += gap + focus.clientHeight * 0.38;
      await wait(() => by('reader-footer-bar').textContent.includes('第' + (target + 1) + '章'), 'footer');
      return { steps, elapsedMs: Math.round(performance.now() - start),
        pixels: viewport.scrollTop, lastSection: target + 1, screens: Math.round(viewport.scrollTop / viewport.clientHeight) };
    },
    async position(i) {
      const ratio = () => {
        const row = section(i);
        if (!row) return 0;
        return (scroller().getBoundingClientRect().top - row.getBoundingClientRect().top) / row.clientHeight;
      };
      await wait(() => ratio() > .32 && ratio() < .44, 'restore within chapter ' + (i + 1) + ' (' + ratio() + ')');
      return ratio();
    },
    async resultCount() {
      await wait(() => by('book-search-summary') && !by('btn-submit-book-search').disabled, 'search');
      return document.querySelectorAll('[data-testid="book-search-hit"]').length;
    },
  };
}

export async function stressBook({ format, evaluate, reload, capture, importFile, digest }) {
  const sample = makeSample(format);
  const { bytes, type, title, firstTitle, lastTitle, end, repeated, stats } = sample;
  const { count } = stats;
  const report = { ...stats, checks: {} };
  const timed = async (name, action) => {
    const start = performance.now();
    const result = await action();
    report.checks[name] = Math.round(performance.now() - start);
    return result;
  };
  const cmd = (name, ...args) => evaluate('window.__atlas.' + name + '(...' + JSON.stringify(args) + ')');
  let driver = await workshopDriver(evaluate);
  await driver.tap('tab-bookshelf');
  await timed('fileInputToShelfMs', async () => {
    const send = importFile || ((name, mime, buf) => driver.file('input-import-book', name, mime, buf));
    await send(title + '.' + format, type, bytes);
    await driver.text('book-card', title);
  });
  const checkChapter = async i => {
    const css = await cmd('ready', i);
    if (format === 'epub') {
      assert.equal(css.heading, 'center');
      assert.equal(css.note, 'right');
      assert.ok(css.indent >= 24, JSON.stringify(css));
      assert.ok(css.overflow <= 1, JSON.stringify(css));
      assert.equal(css.image, 480);
      report.css = css;
    }
  };
  const reopen = async (i, stage) => {
    await timed(stage + 'ReloadMs', reload);
    driver = await workshopDriver(evaluate);
    await evaluate('window.__atlas=(' + commands.toString() + ')(' + JSON.stringify({ format, title }) + ');true');
    await driver.text('book-card', title);
    await timed(stage + 'OpenMs', async () => {
      await cmd('open');
      await checkChapter(i);
    });
  };
  const shot = async name => {
    const paper = await cmd('settle');
    await capture(format + '-' + paper + '-' + name);
  };
  const tool = async id => {
    await driver.tap('btn-toggle-reader-hud');
    await driver.tap(id);
  };
  const setPaper = async paper => {
    await tool('btn-open-typography');
    await driver.tap('reader-paper-theme-' + paper);
    await driver.tap('btn-close-typography-sheet');
    assert.equal(await cmd('settle'), paper);
  };
  const search = async value => {
    await driver.fill('input-book-search', value);
    await driver.tap('btn-submit-book-search');
    await driver.text('book-search-hit', value);
  };

  await reopen(0, 'cold');
  await driver.text('reader-footer-bar', firstTitle);
  await setPaper('paper');
  await shot('open');
  const target = 16;
  report.longScroll = await cmd('scroll', target);
  assert.ok(report.longScroll.screens > 100);
  await checkChapter(target);
  await shot('scroll');
  await cmd('close');
  await reopen(target, 'resume');
  report.restoredRatio = await cmd('position', target);
  await setPaper('night');
  if (format === 'txt') {
    await tool('btn-open-encoding');
    await timed('switchEncodingMs', async () => {
      await driver.tap('encoding-opt-gb18030');
      await driver.text('txt-encoding-notice', 'gb18030');
      assert.equal(await driver.step('contains', 'txt-encoding-preview', repeated), false);
      await driver.tap('encoding-opt-utf-8');
      await driver.text('txt-encoding-notice', 'utf-8');
      await driver.text('txt-encoding-preview', '第' + (target + 1) + '天');
    });
    await shot('encoding');
    await driver.tap('btn-close-encoding-sheet');
  }
  await tool('btn-toggle-toc');
  await driver.tap('reader-tab-search');
  await timed('spineSearchMs', () => search(repeated));
  assert.equal(await cmd('resultCount'), 100);
  await driver.tap('btn-more-book-hits');
  await driver.text('book-search-hit', lastTitle);
  assert.equal(await cmd('resultCount'), count);
  await search(end);
  assert.equal(await cmd('resultCount'), 1);
  await driver.text('book-search-hit', lastTitle);
  await shot('search');
  await timed('lastJumpMs', async () => {
    await driver.tap('book-search-hit');
    await driver.text('reader-footer-bar', lastTitle);
    await checkChapter(count - 1);
  });
  await shot('last');
  await cmd('close');
  await reopen(count - 1, 'final');
  await driver.text('reader-footer-bar', lastTitle);
  await cmd('close');
  assert.equal(await digest(format), stats.sha256, 'stored original bytes changed');
  return report;
}
