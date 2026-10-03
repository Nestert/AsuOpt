import { defineConfig, devices } from '@playwright/test';
const external = process.env.ASUOPT_E2E_BASE_URL;
export default defineConfig({
  testDir: './e2e', fullyParallel: true, retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: external ?? 'http://127.0.0.1:4320', trace: 'retain-on-failure', screenshot: 'only-on-failure', ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 }, launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {} },
  webServer: external ? undefined : { command: 'npm run dev -- --port 4320', url: 'http://127.0.0.1:4320', reuseExistingServer: !process.env.CI },
});
