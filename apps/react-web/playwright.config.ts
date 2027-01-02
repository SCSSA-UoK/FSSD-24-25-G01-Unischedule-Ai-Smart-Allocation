import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  testIgnore: '**/allocation-live-process.spec.ts',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  outputDir: 'test-results',
  use: {
    baseURL: 'http://127.0.0.1:3300',
    browserName: 'chromium',
    channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: [
    {
      command: 'node tests/start-allocation.cjs',
      url: 'http://127.0.0.1:4301/health',
      timeout: 90_000,
      reuseExistingServer: false,
    },
    {
      command: 'npm run build && npm run start -- --host 127.0.0.1 --port 3300',
      url: 'http://127.0.0.1:3300/allocation',
      env: {
        ALLOCATION_API_URL: 'http://127.0.0.1:4301',
        ALLOCATION_API_TIMEOUT_MS: '1000',
      },
      timeout: 90_000,
      reuseExistingServer: false,
    },
  ],
});
