import { expect, test } from '@playwright/test';
import { expectRendered, signInPhone, watch } from './helpers';

test.describe('staging auth', () => {
  test('staging auth: phone test account sign-in, reload keeps session, sign-out', async ({ page }, info) => {
    const w = await watch(page);
    await signInPhone(page);
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.locator('nav.bottomnav')).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.locator('nav.bottomnav')).toBeVisible();

    // First callable-backed pages while signed in.
    for (const path of ['/account', '/notifications', '/messages']) {
      await page.goto(path);
      await expectRendered(page);
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    }
    await w.assertClean(info);

    await page.goto('/account');
    await page.getByRole('button', { name: 'Đăng xuất' }).click();
    await expect(page).toHaveURL(/\/(onboarding|signin)/);
    await page.goto('/home');
    await expect(page, 'protected route must bounce signed-out user').not.toHaveURL(/\/home$/);
  });
});
