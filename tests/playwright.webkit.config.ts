import { defineConfig } from '@playwright/test';
import config from '../playwright.config.js';

// Unified WebKit phone-viewport supplementary engine check (not a substitute for a physical iOS device).
export default defineConfig({
  ...config,
  testDir: './e2e',
  projects: [
    {
      name: 'webkit',
      use: { browserName: 'webkit', hasTouch: true, isMobile: true },
    },
  ],
});
