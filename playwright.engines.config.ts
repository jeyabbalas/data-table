import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * The browser suite in Firefox and in WebKit, the engine of Safari:
 * `npm run test:browser:engines`, or one of the two with `-- --project=webkit`.
 * `npm run test:browser` runs it in Chromium, as `playwright.config.ts` says.
 *
 * A test that cannot run in one of them for a reason that is not the
 * library's skips itself there with `test.skip(browserName === …, reason)`.
 */
export default defineConfig({
  ...base,
  projects: [
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        // Over HTTP/3, one in a hundred downloads of DuckDB's module from
        // jsDelivr never ended, and the test with it.
        launchOptions: { firefoxUserPrefs: { 'network.http.http3.enable': false } },
      },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
});
