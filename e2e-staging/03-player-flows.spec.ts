import { expect, test } from '@playwright/test';
import { expectRendered, signInPhone, watch } from './helpers';

// Headroom: this spec measures 84-90s against the 90s config timeout. Staging run
// 46088835738 failed twice at 90s; run 46048781960 was borderline. 150s only for this file.
test.setTimeout(150_000);

test.describe('staging player', () => {
  test('staging player: search, venue, favourite, account, clubs, notifications, messages', async ({ page }, info) => {
    const w = await watch(page);
    await signInPhone(page);

    await test.step('search lists venues', async () => {
      await page.goto('/search');
      await expect(page.getByTestId('search-result').first()).toBeVisible({ timeout: 30_000 });
      expect(await page.getByTestId('search-result').count()).toBeGreaterThan(0);
    });

    await test.step('favourite toggle (restored afterwards)', async () => {
      const firstFav = page.locator('[data-testid^="venue-favorite-"]').first();
      await expect(firstFav).toBeVisible();
      const testId = await firstFav.getAttribute('data-testid');
      expect(testId, 'favourite toggle button must expose venue-favorite-<id> testid').toBeTruthy();

      const fav = page.getByTestId(testId!);
      const before = (await fav.getAttribute('aria-pressed')) ?? 'false';
      try {
        await fav.click();
        await expect(fav).not.toHaveAttribute('aria-pressed', before);
      } finally {
        const current = await fav.getAttribute('aria-pressed').catch(() => null);
        if (current !== null && current !== before) {
          await fav.click();
          await expect(fav).toHaveAttribute('aria-pressed', before);
        }
      }
    });

    await test.step('open venue page', async () => {
      await page.locator('[data-testid^="venue-book-"]').first().click();
      await expect(page).toHaveURL(/\/(direct|venue)\/[^/]+/);
      await expectRendered(page);
    });

    for (const path of ['/favorites', '/account', '/clubs', '/notifications', '/messages']) {
      await test.step(`open ${path}`, async () => {
        await page.goto(path);
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await expectRendered(page);
        await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
      });
    }

    await w.assertClean(info);
  });
});
