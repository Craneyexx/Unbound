import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stressBook } from '../largebooks/visit.mjs';

function listNativeBookFiles(adbPath, serial, extension) {
  try {
    const out = execFileSync(
      adbPath,
      ['-s', serial, 'shell', 'run-as', 'app.unbound.story', 'ls', 'files/unbound/books'],
      { encoding: 'utf8' },
    );
    return new Set(
      out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((name) => name.endsWith('.' + extension)),
    );
  } catch {
    return new Set();
  }
}

function digestNativeBookFile(adbPath, serial, fileName) {
  const raw = execFileSync(
    adbPath,
    ['-s', serial, 'exec-out', 'run-as', 'app.unbound.story', 'cat', 'files/unbound/books/' + fileName],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return createHash('sha256').update(raw).digest('hex');
}

export async function runLargeBooks({ cdp, runCase, captureAndroidScreen, shotsDir, adbPath, serial }) {
  const reload = async () => {
    const previous = await cdp.evalJs('performance.timeOrigin');
    await cdp.evalJs('setTimeout(()=>location.reload(),30);true');
    const end = Date.now() + 30000;
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 150));
      if (
        await cdp
          .evalJs(
            'performance.timeOrigin!==' +
              previous +
              ' && !!document.querySelector("[data-testid=tab-bookshelf]")',
          )
          .catch(() => false)
      ) {
        return;
      }
    }
    const diag = await cdp
      .evalJs(
        'JSON.stringify({sameOrigin:performance.timeOrigin===' +
          previous +
          ',hasTab:!!document.querySelector("[data-testid=tab-bookshelf]"),text:(document.body?.innerText||"").slice(0,160)})',
      )
      .catch((e) => String(e));
    throw new Error('App not ready after reload in large-book stress test: ' + diag);
  };

  for (const [caseNum, format, label] of [
    ['18', 'txt', '18. Stage 4 Large TXT: Cold Open, Continuous Scroll, Encoding Switch, Full Search & Integrity'],
    ['19', 'epub', '19. Stage 4 Large EPUB: Cold Open, Author CSS + SVG, Continuous Scroll, Full Search & Integrity'],
  ]) {
    await runCase(label, async () => {
      const beforeFiles = listNativeBookFiles(adbPath, serial, format);
      const report = await stressBook({
        format,
        evaluate: (expression) => cdp.evalJs(expression),
        reload,
        capture: async (name) => {
          captureAndroidScreen(`${caseNum}-${name}.png`);
        },
        digest: async (ext) => {
          const afterFiles = listNativeBookFiles(adbPath, serial, ext);
          const added = Array.from(afterFiles).filter((name) => !beforeFiles.has(name));
          if (added.length !== 1) {
            throw new Error(`Expected 1 newly imported .${ext} file in files/books, found ${added.length}`);
          }
          return digestNativeBookFile(adbPath, serial, added[0]);
        },
      });
      writeFileSync(join(shotsDir, `largebook-${format}.json`), JSON.stringify(report, null, 2));
      return `${format.toUpperCase()} ${report.count} ch (${report.hanCharacters} han, ${(report.bytes / 1024).toFixed(0)} KB), cold=${report.checks.coldOpenMs}ms, scroll=${report.longScroll.screens} screens, restore=${report.restoredRatio.toFixed(2)}, search=${report.checks.spineSearchMs}ms, sha256=OK`;
    });
  }
}
