import { defineConfig, devices } from '@playwright/test';

/** End-to-end tests run against the production build with a throwaway database and a test-only editor account. */
export const TEST_EDITOR = { username: 'e2e-editor', password: 'only-for-local-e2e-tests' };
const port = 8898;
export default defineConfig({
  testDir: 'tests/e2e', outputDir: 'var/e2e/results', timeout: 40_000, expect: { timeout: 8_000 }, fullyParallel: true, workers: process.env.CI ? 2 : 4, retries: process.env.CI ? 1 : 0, reporter: process.env.CI ? [['list'], ['html', { outputFolder: 'var/e2e/report', open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${port}`, trace: 'retain-on-failure', launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } },
  // The desktop tests open the street map, which needs WebGL in software where there is no graphics card. The phone tests do not.
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testIgnore: /mobile/ },
    { name: 'mobile', use: { ...devices['Pixel 7'], launchOptions: {} }, testMatch: /mobile/ },
  ],
  webServer: { command: `rm -rf var/e2e/db && mkdir -p var/e2e/db && npm run start -- --port ${port}`, port, timeout: 60_000, reuseExistingServer: false, env: { NOX_DB: 'var/e2e/db/test.sqlite', NOX_ADMIN_USER: TEST_EDITOR.username, NOX_ADMIN_PASSWORD: TEST_EDITOR.password } },
});
