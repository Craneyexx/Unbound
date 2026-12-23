import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import {
  workshopDriver,
  seedWorkshop,
  reviewWorkshop,
  reviewEmptyWorkshop,
} from '../workshop/visit.mjs';

for (const [device, width, height] of [
  ['desktop', 1280, 800],
  ['phone', 390, 844],
] as const) {
  test(
    'stage3 gallery · ' + device + ' real two-theme workshop inventory',
    async ({ page, browserName }) => {
      test.setTimeout(180_000);
      const root =
        'artifacts/stage3/' +
        (process.env.STAGE3_RUN || 'browser') +
        '/' +
        browserName +
        '-' +
        device;
      mkdirSync(root, { recursive: true });
      const exceptions: string[] = [];
      page.on('pageerror', (error) => exceptions.push(error.message));
      const remote: string[] = [];
      page.on('request', (request) => {
        if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:'))
          remote.push(request.url());
      });
      await page.setViewportSize({ width, height });
      await page.goto('/');
      const driver = await workshopDriver((script) => page.evaluate(script));
      const empty = await reviewEmptyWorkshop(driver, async (name) => {
        await page.screenshot({ path: root + '/' + name + '.png' });
      });
      await seedWorkshop(driver);
      const result = await reviewWorkshop(driver, async (name) => {
        await page.screenshot({ path: root + '/' + name + '.png' });
      });
      writeFileSync(root + '/layout.json', JSON.stringify([...empty, ...result], null, 2));
      expect(exceptions).toEqual([]);
      expect(remote).toEqual([]);
    },
  );
}
