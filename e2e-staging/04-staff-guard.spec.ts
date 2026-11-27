import { expect, test } from '@playwright/test';
import { NON_STAFF_OTP, NON_STAFF_PHONE, expectRendered, signInPhone, waitForStaffProfileResponse, watch } from './helpers';

test.describe('staging staff guard', () => {
  test('staging staff guard: non-staff cannot see /admin; phone-only has no 2FA row', async ({ page }, info) => {
    const w = await watch(page);
    await signInPhone(page, NON_STAFF_PHONE, NON_STAFF_OTP);

    // StaffGuard: getMyStaffProfile -> staff null -> <Navigate to /home>.
    const adminStaffRes = await waitForStaffProfileResponse(page, () => page.goto('/admin'));
    expect(adminStaffRes.status, 'getMyStaffProfile on /admin must return 200').toBe(200);
    expect(adminStaffRes.result?.staff ?? null, 'non-staff test account must not be staff').toBeNull();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('admin-tab-users')).toHaveCount(0);
    await expectRendered(page);

    // canEnrollTotp: phone-only (providerId 'phone') => no "Xác thực 2 bước" row.
    const accountStaffRes = await waitForStaffProfileResponse(page, () => page.goto('/account'));
    expect(accountStaffRes.status, 'getMyStaffProfile on /account must return 200').toBe(200);
    expect(accountStaffRes.result?.staff ?? null).toBeNull();
    await expectRendered(page);
    await expect(page.getByText('Xác thực 2 bước')).toHaveCount(0);

    // getMyStaffProfile must answer cleanly for a non-staff user (no 401/403/404/5xx).
    await w.assertClean(info);
  });
});
