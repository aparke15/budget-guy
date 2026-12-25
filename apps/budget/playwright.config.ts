import { defineConfig, devices } from '@playwright/test'
import { availableParallelism } from 'node:os'

import { FAKE_ANON_KEY } from '@kit/testing/control'

import { APP_PORT, APP_URL, SUPABASE_PORT, SUPABASE_URL } from './e2e/addresses.ts'

const CI = Boolean(process.env['CI'])

/*
 * Browser tests for the built app. See the README's "Browser tests" for how to run and write them.
 *
 * Named *.e2e.ts so that Vitest, which runs this package's unit tests, leaves them alone.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  // Playwright would take half of the machine's cores. All the browsers share one app and one fake
  // Supabase, so past six they mostly wait for each other: on 32 cores, 16 took as long as 6 and
  // WebKit's tests timed out. CI's runners are small enough to leave alone.
  ...(CI ? {} : { workers: Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2))) }),
  forbidOnly: CI,
  // No retries: a test that only passes the second time is a test to fix.
  retries: 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: APP_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // The app is mainly for an iPhone, so both run at phone size, with touch.
  projects: [
    { name: 'chromium', use: { ...devices['Pixel 7'] } },
    { name: 'webkit', use: { ...devices['iPhone 15'] } },
  ],
  webServer: [
    {
      name: 'fake supabase',
      command: 'node ../../packages/testing/src/serve-fake-supabase.ts',
      url: `${SUPABASE_URL}/health`,
      env: { FAKE_SUPABASE_PORT: String(SUPABASE_PORT) },
      reuseExistingServer: !CI,
    },
    {
      name: 'app',
      // --ip keeps it to this machine and to one address: "localhost" can mean two.
      command: `pnpm build && wrangler pages dev dist --ip 127.0.0.1 --port ${APP_PORT}`,
      url: APP_URL,
      env: {
        CONTACT_EMAIL: 'privacy@example.test',
        VITE_SUPABASE_URL: SUPABASE_URL,
        VITE_SUPABASE_ANON_KEY: FAKE_ANON_KEY,
        WRANGLER_SEND_METRICS: 'false',
      },
      reuseExistingServer: !CI,
      timeout: 120_000,
    },
  ],
})
