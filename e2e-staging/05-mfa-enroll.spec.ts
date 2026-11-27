import { expect, test, type Page } from '@playwright/test';
import process from 'node:process';
import {
  assertSafeGrantTarget,
  containsPublicTestPhone,
  totp,
  waitForStaffProfileResponse,
  watch,
} from './helpers';

// Disable trace/video/screenshot on sensitive staff auth/MFA flows so passwords and TOTP secrets are never written to artifacts.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const {
  STAGING_UNENROLLED_STAFF_EMAIL,
  STAGING_UNENROLLED_STAFF_PASSWORD,
  STAGING_ALLOW_DESTRUCTIVE_ENROLL,
  STAGING_STAFF_EMAIL,
  STAGING_STAFF_PASSWORD,
  STAGING_TOTP_SECRET,
  STAGING_GRANT_TARGET,
} = process.env;

async function signInWithEmailAndTotp(
  page: Page,
  email: string,
  password: string,
  totpSecret: string,
) {
  await page.goto('/signin');
  await page.getByPlaceholder('ban@example.com').fill(email);
  await page.getByPlaceholder('Nhập mật khẩu').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập bằng email' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Xác thực hai bước' })).toBeVisible({
    timeout: 30_000,
  });
  await page.getByLabel('Mã xác thực 6 chữ số').fill(totp(totpSecret));
  await page.getByRole('button', { name: 'Xác nhận' }).click();
  await expect(page, 'BLOCKER mfa: sign-in never left /signin').not.toHaveURL(/\/signin/, {
    timeout: 30_000,
  });
}

async function signInEnrolledStaffToAdmin(page: Page) {
  await signInWithEmailAndTotp(
    page,
    STAGING_STAFF_EMAIL!,
    STAGING_STAFF_PASSWORD ?? '',
    STAGING_TOTP_SECRET!,
  );
  const staffRes = await waitForStaffProfileResponse(page, () => page.goto('/admin'));
  expect(staffRes.status, 'getMyStaffProfile on /admin must return 200').toBe(200);
  expect(staffRes.result?.staff, 'staff profile missing after MFA sign-in').toBeTruthy();
  expect(
    staffRes.result?.mfaVerified,
    'expected verified second-factor claim after TOTP sign-in',
  ).toBe(true);
  await expect(page.getByTestId('admin-tab-users')).toBeVisible({ timeout: 30_000 });
}

test.describe('staging mfa enroll (manual-gated)', () => {
  test('staging mfa enroll: un-enrolled staff reaches TOTP enroll panel', async ({ page }, info) => {
    test.skip(
      !STAGING_UNENROLLED_STAFF_EMAIL || !STAGING_UNENROLLED_STAFF_PASSWORD,
      'set STAGING_UNENROLLED_STAFF_EMAIL and STAGING_UNENROLLED_STAFF_PASSWORD to test TOTP enrollment panel',
    );
    const w = await watch(page);
    await page.goto('/signin');
    await page.getByPlaceholder('ban@example.com').fill(STAGING_UNENROLLED_STAFF_EMAIL!);
    await page.getByPlaceholder('Nhập mật khẩu').fill(STAGING_UNENROLLED_STAFF_PASSWORD!);
    await page.getByRole('button', { name: 'Đăng nhập bằng email' }).click();

    const mfaHeading = page.getByRole('heading', { level: 1, name: 'Xác thực hai bước' });
    const waitMfa = mfaHeading
      .waitFor({ state: 'visible', timeout: 30_000 })
      .then(() => 'mfa' as const);
    const waitNavigated = page
      .waitForURL((u) => !/\/signin/.test(u.pathname), { timeout: 30_000 })
      .then(() => 'navigated' as const);
    void waitMfa.catch(() => {});
    void waitNavigated.catch(() => {});

    const signInOutcome = await Promise.race([waitMfa, waitNavigated]);
    if (signInOutcome === 'mfa') {
      throw new Error(
        'STAGING_UNENROLLED_STAFF_EMAIL is already enrolled in MFA; use a separate un-enrolled throwaway staff account.',
      );
    }

    await expect(page).not.toHaveURL(/\/signin/, { timeout: 5_000 });

    const staffRes = await waitForStaffProfileResponse(page, () => page.goto('/admin'));
    expect(staffRes.status, 'getMyStaffProfile on /admin must return 200').toBe(200);
    expect(staffRes.result?.staff, 'account in STAGING_UNENROLLED_STAFF_EMAIL is not active staff').toBeTruthy();

    test.skip(
      !staffRes.result?.mfaRequired,
      'STAFF_MFA_REQUIRED=false on staging: StaffGuard does not require TOTP enrollment (skipping instead of false pass)',
    );
    expect(
      staffRes.result?.mfaVerified,
      'un-enrolled staff unexpectedly reported mfaVerified=true',
    ).toBe(false);

    await expect(
      page.getByRole('heading', { level: 1, name: 'Bật xác thực hai bước' }),
    ).toBeVisible({ timeout: 15_000 });
    const start = page.getByRole('button', { name: 'Bắt đầu' });
    await expect(start).toBeVisible();
    await start.click();

    await expect(page.locator('code').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Tạo lại khóa' })).toBeVisible();
    await expect(page.getByLabel('Mã 6 chữ số')).toBeVisible();

    const secret = (await page.locator('code').first().innerText()).trim();
    const generatedCode = totp(secret);
    expect(generatedCode).toMatch(/^\d{6}$/);

    if (STAGING_ALLOW_DESTRUCTIVE_ENROLL === '1') {
      await page.getByLabel('Mã 6 chữ số').fill(generatedCode);
      const postEnroll = await waitForStaffProfileResponse(page, () =>
        page.getByRole('button', { name: 'Xác nhận' }).last().click(),
      );
      expect(postEnroll.status).toBe(200);

      if (postEnroll.result?.mfaVerified) {
        await expect(page.getByTestId('admin-tab-users')).toBeVisible({ timeout: 30_000 });
      } else {
        await expect(
          page.getByRole('heading', { level: 1, name: 'Cần xác thực hai bước' }),
        ).toBeVisible({ timeout: 30_000 });
        await page.getByRole('button', { name: 'Đăng xuất' }).click();
        await expect(page).toHaveURL(/\/(signin|onboarding)/, { timeout: 30_000 });
        await signInWithEmailAndTotp(
          page,
          STAGING_UNENROLLED_STAFF_EMAIL!,
          STAGING_UNENROLLED_STAFF_PASSWORD!,
          secret,
        );
        const verifiedRes = await waitForStaffProfileResponse(page, () => page.goto('/admin'));
        expect(verifiedRes.status).toBe(200);
        expect(verifiedRes.result?.mfaVerified).toBe(true);
        await expect(page.getByTestId('admin-tab-users')).toBeVisible({ timeout: 30_000 });
      }
    }

    await w.assertClean(info);
  });

  test('staging mfa enroll: enrolled staff signs in with TOTP and reaches /admin with verified MFA claim', async ({
    page,
  }, info) => {
    test.skip(
      !STAGING_STAFF_EMAIL || !STAGING_STAFF_PASSWORD || !STAGING_TOTP_SECRET,
      'set STAGING_STAFF_EMAIL, STAGING_STAFF_PASSWORD, and STAGING_TOTP_SECRET of an enrolled staff account',
    );
    const w = await watch(page);
    await signInEnrolledStaffToAdmin(page);
    await w.assertClean(info);
  });

  test('staging mfa enroll: grant support_agent with venue scope to dedicated STAGING_GRANT_TARGET', async ({
    page,
  }, info) => {
    test.skip(
      !STAGING_STAFF_EMAIL ||
        !STAGING_STAFF_PASSWORD ||
        !STAGING_TOTP_SECRET ||
        !STAGING_GRANT_TARGET,
      'set STAGING_STAFF_EMAIL, STAGING_STAFF_PASSWORD, STAGING_TOTP_SECRET, and non-public STAGING_GRANT_TARGET',
    );
    const grantTarget = assertSafeGrantTarget(STAGING_GRANT_TARGET!);

    const w = await watch(page);
    await signInEnrolledStaffToAdmin(page);

    await page.getByTestId('admin-user-query').fill(grantTarget);
    await page.getByTestId('admin-user-search').click();
    const firstResult = page.locator('[data-testid^="admin-user-result-"]').first();
    await expect(firstResult).toBeVisible();
    const resultText = await firstResult.innerText();
    expect(
      containsPublicTestPhone(resultText),
      'Refusing to open or grant staff role to public staging test account (+84901234567).',
    ).toBe(false);
    await firstResult.click();

    const detail = page.getByTestId('admin-user-detail');
    await expect(detail).toBeVisible();
    const detailText = await detail.innerText();
    const phoneValue = await page.getByTestId('admin-user-phone').inputValue();
    const nameValue = await page.getByTestId('admin-user-name').inputValue();
    expect(
      [resultText, detailText, phoneValue, nameValue].some((v) => containsPublicTestPhone(v)),
      'Refusing to grant staff role to public staging test account (+84901234567).',
    ).toBe(false);

    await page.getByTestId('admin-user-staff-role').selectOption('support_agent');
    const venues = page.getByTestId('admin-user-staff-venues');
    await venues.locator('option:not([disabled])').first().waitFor({ state: 'attached', timeout: 20_000 });
    await venues.selectOption({ index: 0 });
    await page.getByTestId('admin-user-reason').fill(`e2e-${Date.now()} grant`);
    await page.getByTestId('admin-user-staff-save').click();
    await expect(page.getByText('Đã cấp quyền hỗ trợ.')).toBeVisible();
    // Revoke note: adminRevokeStaff sets status="suspended" (causing getMyStaffProfile -> HTTP 403), not doc deletion.
    await w.assertClean(info);
  });
});
