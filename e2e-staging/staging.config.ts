import { defineConfig, devices } from '@playwright/test';
import process from 'node:process';
import { STAGING_LOCALE, resolveCaptureOptions, resolveStagingBaseUrl } from './guard';

const baseURL = resolveStagingBaseUrl(process.env.STAGING_URL);
const capture = resolveCaptureOptions(process.env);

// Runs against the DEPLOYED staging site. No webServer.
export default defineConfig({
  testDir: '.',
  testMatch: /\d\d-.*\.spec\.ts/,
  outputDir: './results',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './report' }]],
  use: {
    baseURL,
    // The app picks its language from navigator.languages when no choice is
    // saved (sport-host #276, 2026-12-04). Headless Chromium on ubuntu-24.04
    // reports en-US, so staging rendered in English and every Vietnamese
    // selector ('Đăng nhập', 'Nhận mã OTP') failed. Pin vi-VN, the same as
    // sport-host's own web/playwright.config.ts.
    locale: STAGING_LOCALE,
    trace: capture.trace,
    screenshot: capture.screenshot,
    video: capture.video,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'mobile',
      testMatch: /01-health\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
