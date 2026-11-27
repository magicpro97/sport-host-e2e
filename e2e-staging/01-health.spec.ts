import { expect, test, type Page } from '@playwright/test';
import { APP_CHECK_SITE_KEY, expectRendered, watch } from './helpers';

const HEALTH_ROUTES: Array<{
  path: string;
  verifyMarker: (page: Page) => Promise<void>;
}> = [
  {
    path: '/signin',
    verifyMarker: async (page) => {
      await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible();
      await expect(page.getByPlaceholder('901 234 567')).toBeVisible();
    },
  },
  {
    path: '/search',
    verifyMarker: async (page) => {
      await expect(page.getByTestId('court-search')).toBeVisible();
      await expect(page.getByTestId('court-search-input')).toBeVisible();
    },
  },
  {
    path: '/gioi-thieu/',
    verifyMarker: async (page) => {
      await expect(page.locator('#root')).toHaveCount(0);
      await expect(page.locator('#about-title')).toBeVisible();
      await expect(page).toHaveTitle(/Giới thiệu Playessa/);
    },
  },
  {
    path: '/solo/',
    verifyMarker: async (page) => {
      await expect(page.locator('#root')).toHaveCount(0);
      await expect(page.locator('#solo-title')).toBeVisible();
      await expect(page.getByTestId('solo-landing-cta')).toBeVisible();
      await expect(page).toHaveTitle(/Playessa Solo/);
    },
  },
  {
    path: '/terms',
    verifyMarker: async (page) => {
      await expect(page.getByTestId('legal-terms')).toBeVisible();
      await expect(page.locator('h1.legal-title')).toBeVisible();
    },
  },
  {
    path: '/privacy',
    verifyMarker: async (page) => {
      await expect(page.getByTestId('legal-privacy')).toBeVisible();
      await expect(page.locator('h1.legal-title')).toBeVisible();
    },
  },
  {
    path: '/operating-rules',
    verifyMarker: async (page) => {
      await expect(page.getByTestId('legal-operating-rules')).toBeVisible();
      await expect(page.locator('h1.legal-title')).toBeVisible();
    },
  },
];

test.describe('staging health', () => {
  test('staging health: homepage loads, no pageerror, no callable 401', async ({ page }, info) => {
    const w = await watch(page);
    const res = await page.goto('/');
    expect(res?.status()).toBe(200);
    await expectRendered(page);
    await page.goto('/search');
    await expectRendered(page);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    await w.assertClean(info);
  });

  for (const { path, verifyMarker } of HEALTH_ROUTES) {
    test(`staging health: ${path} returns 200 and renders`, async ({ page }, info) => {
      const w = await watch(page);
      const res = await page.goto(path);
      expect(res?.status(), `status for ${path}`).toBe(200);
      await expect(page, `unexpected redirect away from ${path}`).toHaveURL(
        new RegExp(`${path.replace(/\/$/, '')}/?$`),
      );
      await expectRendered(page);
      await verifyMarker(page);
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
      await w.assertClean(info);
    });
  }

  test('staging health: live bundle carries App Check site key', async ({ page }) => {
    test.skip(
      !APP_CHECK_SITE_KEY,
      'set STAGING_RECAPTCHA_SITE_KEY (or APP_CHECK_SITE_KEY) to verify live bundle carries the App Check site key',
    );
    const res = await page.goto('/');
    const html = await res!.text();
    const srcs = [...html.matchAll(/(?:src|href)="([^"]+\.js)"/g)].map((m) => m[1]);
    expect(srcs.length, 'no script tags in homepage html').toBeGreaterThan(0);
    const checked: string[] = [];
    let found = false;
    for (const src of srcs) {
      const url = new URL(src, page.url()).toString();
      const body = await (await page.request.get(url)).text();
      checked.push(url);
      if (body.includes(APP_CHECK_SITE_KEY!)) {
        found = true;
        break;
      }
    }
    expect(found, `BLOCKER: App Check site key missing from bundle(s): ${checked.join(', ')}`).toBe(
      true,
    );
  });
});
