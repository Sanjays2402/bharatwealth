import { defineConfig } from '@playwright/test';
/** Uses Edge on Windows so nothing extra needs downloading; Chromium elsewhere. */
export default defineConfig({
  testDir: 'e2e', testMatch: '*.spec.ts', fullyParallel: true, workers: process.env.CI ? 2 : '50%', forbidOnly: !!process.env.CI, retries: 0, reporter: 'line', timeout: 30_000,
  use: { baseURL: 'http://localhost:14370', ...(process.platform === 'win32' ? { channel: 'msedge' } : {}), viewport: { width: 1280, height: 860 } },
  webServer: { command: 'npm run dev', url: 'http://localhost:14370', reuseExistingServer: !process.env.CI },
});
