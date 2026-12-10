import { defineConfig } from '@playwright/test';

/**
 * Smoke tests against the real server serving the built web app.
 * Needs Postgres (E2E_DATABASE_URL, default relic_e2e on localhost) and a
 * prior `pnpm --filter @relic/web build`.
 */
const port = Number(process.env.E2E_PORT ?? 3100);
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  workers: 1,
  use: {
    baseURL: `http://localhost:${port}`,
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: {
    command: 'pnpm --filter @relic/server e2e:serve',
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
