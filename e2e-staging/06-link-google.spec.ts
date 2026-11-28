import { expect, test } from '@playwright/test';
import { popupHasSelectAccount } from './guard';
import { NON_STAFF_OTP, NON_STAFF_PHONE, expectRendered, signInPhone, watch } from './helpers';

test.describe('staging link google', () => {
  test('staging link google: popup opens with select_account; closing it keeps account unlinked', async ({
    page,
    context,
  }, info) => {
    const w = await watch(page);
    await signInPhone(page, NON_STAFF_PHONE, NON_STAFF_OTP);

    await page.goto('/account');
    await expectRendered(page);

    // Abort every Google OAuth request: no Google credentials are used, and the popup
    // can never complete, which is exactly the popup-closed path under test (A5: the
    // app returns null for auth/popup-closed-by-user, so no toast is asserted).
    const googleUrls: string[] = [];
    await context.route(/accounts\.google\.com/, async (route) => {
      googleUrls.push(route.request().url());
      await route.abort();
    });

    // Panel is closed by default: open the "Liên kết Google" row first.
    const row = page.getByTestId('account-row-google');
    await expect(row, 'BLOCKER link google: account-row-google missing (phone provider expected)').toBeVisible();
    await row.click();

    const linkButton = page.getByTestId('account-link-google');
    await expect(linkButton, 'BLOCKER link google: account-link-google button missing').toBeVisible();

    const popupPromise = context.waitForEvent('page');
    await linkButton.click();
    const popup = await popupPromise;

    // A2: the popup must carry prompt=select_account — either in the Google query of
    // the aborted request or in the popup's own (handler) URL. Evidence is captured
    // URLs, never an unobservable claim.
    await expect
      .poll(
        () =>
          googleUrls.some((url) => popupHasSelectAccount(url)) ||
          popupHasSelectAccount(popup.url()),
        {
          message: `no select_account in popup URLs; captured=${JSON.stringify(googleUrls)} popup=${popup.url()}`,
        },
      )
      .toBe(true);

    await popup.close();

    // A5: closing the popup produces NO toast; observable evidence is the button
    // re-enabling and the account staying unlinked.
    await expect(
      linkButton,
      'BLOCKER link google: button must be enabled again after the popup closes',
    ).toBeEnabled();
    await expect(
      page.getByTestId('account-google-linked'),
      'account must stay unlinked after the popup closes',
    ).toHaveCount(0);

    await w.assertClean(info);
  });
});
