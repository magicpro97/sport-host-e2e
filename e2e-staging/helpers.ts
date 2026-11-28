import process from 'node:process';
import { expect, type Page, type TestInfo } from '@playwright/test';
import {
  NON_STAFF_OTP,
  NON_STAFF_PHONE,
  TEST_OTP,
  TEST_PHONE,
  assertSafeGrantTarget,
  containsPublicTestPhone,
  filterBlockingFailures,
  redactSensitiveText,
  resolveAppCheckSiteKey,
  totp,
  type NetFailure,
} from './guard';

export {
  NON_STAFF_OTP,
  NON_STAFF_PHONE,
  TEST_OTP,
  TEST_PHONE,
  assertSafeGrantTarget,
  containsPublicTestPhone,
  filterBlockingFailures,
  resolveAppCheckSiteKey,
  totp,
  type NetFailure,
};

export const APP_CHECK_SITE_KEY = resolveAppCheckSiteKey(process.env);

const CALLABLE_URL = /cloudfunctions\.net|\.run\.app/;
const APPCHECK_URL = /firebaseappcheck\.googleapis\.com/;
const COLLECT_PHONE_GRACE_MS = 3_000;

export type StaffProfileResponse = {
  status: number;
  result: {
    staff: Record<string, unknown> | null;
    mfaRequired?: boolean;
    mfaVerified?: boolean;
  } | null;
};

/** Records page errors and failing callable / App Check responses for the whole test. */
export async function watch(page: Page) {
  // Playwright-driven Chrome scores 0.1 on reCAPTCHA Enterprise, so App Check 403s. A staging debug token
  // (Firebase console > App Check > Manage debug tokens) bypasses it; never commit the value.
  const debugToken = process.env.STAGING_APPCHECK_DEBUG_TOKEN?.trim();
  if (debugToken) {
    await page.addInitScript((t) => {
      (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN = t;
    }, debugToken);
  }
  const secrets = [
    process.env.STAGING_APPCHECK_DEBUG_TOKEN,
    process.env.STAGING_STAFF_PASSWORD,
    process.env.STAGING_UNENROLLED_STAFF_PASSWORD,
    process.env.STAGING_TOTP_SECRET,
  ];
  const failures: NetFailure[] = [];
  const pageErrors: string[] = [];
  const pending = new Set<Promise<void>>();

  page.on('pageerror', (e) => {
    pageErrors.push(redactSensitiveText(e.message, secrets));
  });
  page.on('response', (res) => {
    const url = res.url();
    const kind = CALLABLE_URL.test(url) ? 'callable' : APPCHECK_URL.test(url) ? 'appcheck' : null;
    if (!kind || res.status() < 400) return;
    const task = res
      .text()
      .then((t) => t.slice(0, 300), () => '')
      .then((rawBody) => {
        failures.push({
          status: res.status(),
          url: redactSensitiveText(url, secrets),
          body: redactSensitiveText(rawBody, secrets),
          kind,
        });
      })
      .finally(() => {
        pending.delete(task);
      });
    pending.add(task);
  });

  return {
    failures,
    pageErrors,
    /** Fails on any App Check failure or any un-allowlisted callable HTTP >= 400 response. */
    async assertClean(info: TestInfo, allow: string[] = []) {
      await Promise.allSettled([...pending]);
      await info.attach('net-failures.json', {
        body: redactSensitiveText(JSON.stringify(failures, null, 2), secrets),
        contentType: 'application/json',
      });
      const bad = filterBlockingFailures(failures, allow);
      expect(bad, `BLOCKER callable/AppCheck failures:\n${JSON.stringify(bad, null, 2)}`).toEqual(
        [],
      );
      expect(pageErrors, `BLOCKER pageerror:\n${pageErrors.join('\n')}`).toEqual([]);
    },
  };
}

/** Captures the `getMyStaffProfile` request: a `miscCommands` POST (ADR 0014) or the legacy direct callable URL. */
export async function waitForStaffProfileResponse(
  page: Page,
  trigger: () => Promise<unknown>,
): Promise<StaffProfileResponse> {
  const respPromise = page.waitForResponse(
    (res) => {
      if (res.request().method() !== 'POST') return false;
      const url = res.url();
      if (/misccommands/i.test(url)) {
        return (res.request().postData() ?? '').includes('getMyStaffProfile');
      }
      return /getmystaffprofile/i.test(url);
    },
    { timeout: 30_000 },
  );
  await trigger();
  const res = await respPromise;
  const json = (await res.json().catch(() => null)) as {
    result?: StaffProfileResponse['result'];
    data?: StaffProfileResponse['result'];
  } | null;
  return {
    status: res.status(),
    result: json?.result ?? json?.data ?? null,
  };
}

/** Page rendered something real (not blank / not the bare shell). */
export async function expectRendered(page: Page) {
  await expect
    .poll(async () => (await page.locator('body').innerText()).trim().length, {
      message: 'blank screen',
    })
    .toBeGreaterThan(20);
}

/** Phone OTP sign-in through the real UI. Defaults to the public staging test account (a staff owner); pass the non-staff pair for guard specs. */
export async function signInPhone(page: Page, phone = TEST_PHONE, otp = TEST_OTP) {
  await page.goto('/signin');
  await page.getByPlaceholder('901 234 567').fill(phone);
  await page.getByRole('button', { name: 'Nhận mã OTP' }).click();
  await page.getByPlaceholder('6 chữ số').fill(otp);
  await page.getByRole('button', { name: 'Xác nhận' }).click();
  await finishOnboarding(page, phone);
}

/** After auth: complete profile if truly missing, accept LegalGate if shown, then wait for /home shell. */
async function finishOnboarding(page: Page, ownPhone = TEST_PHONE) {
  const deadline = Date.now() + 45_000;
  let collectPhoneSince: number | null = null;

  while (Date.now() < deadline) {
    const pathname = new URL(page.url()).pathname;
    if (/\/home$/.test(pathname)) {
      collectPhoneSince = null;
      const legalCheckbox = page.getByTestId('legal-gate-checkbox');
      if (await legalCheckbox.isVisible().catch(() => false)) {
        try {
          await legalCheckbox.check({ timeout: 2_000 });
          await page.getByTestId('legal-gate-accept').click({ timeout: 2_000 });
        } catch {
          // detached / navigated while accepting; re-evaluate on next tick
        }
      } else if (await page.locator('nav.bottomnav').isVisible().catch(() => false)) {
        return;
      }
    } else if (pathname.includes('/collect-phone')) {
      if (collectPhoneSince === null) {
        collectPhoneSince = Date.now();
      }
      if (await page.getByText('Lưu hồ sơ thất bại').isVisible().catch(() => false)) {
        throw new Error('BLOCKER auth: saveProfile failed on /collect-phone');
      }
      // Wait past AuthContext.loadProfile's initial retry window so existing accounts auto-redirect instead of overwriting profile data.
      if (Date.now() - collectPhoneSince >= COLLECT_PHONE_GRACE_MS) {
        try {
          const name = page.getByPlaceholder('Nguyễn Văn A');
          if ((await name.isVisible()) && !(await name.inputValue({ timeout: 2_000 }))) {
            await name.fill('E2E Staging', { timeout: 2_000 });
          }
          const phone = page.getByPlaceholder('912 345 678');
          if ((await phone.isVisible()) && !(await phone.inputValue({ timeout: 2_000 }))) {
            await phone.fill(`+84${ownPhone}`, { timeout: 2_000 });
          }
          await page.getByTestId('collect-phone-consent-checkbox').check({ timeout: 2_000 });
          await page.getByTestId('collect-phone-submit').click({ timeout: 2_000 });
        } catch {
          // detached / redirected; loop re-evaluates
        }
      }
    } else {
      collectPhoneSince = null;
    }
    await page.waitForTimeout(500);
  }

  await expect(page, 'BLOCKER auth: never reached /home').toHaveURL(/\/home$/);
  await expect(
    page.locator('nav.bottomnav'),
    'BLOCKER auth: /home remained blocked by LegalGate or loading state',
  ).toBeVisible();
}
