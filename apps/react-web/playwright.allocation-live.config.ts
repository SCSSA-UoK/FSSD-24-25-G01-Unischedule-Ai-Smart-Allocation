import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests', testMatch: 'allocation-live-process.spec.ts',
  timeout: 30000, expect: { timeout: 10000 }, workers: 1, fullyParallel: false,
  reporter: 'list', outputDir: 'test-results/allocation-live-process',
  use: { browserName: 'chromium', channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
    trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
