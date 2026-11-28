# Staging E2E

Read-mostly Playwright suite against the DEPLOYED staging site (default `https://sport-host-staging.web.app`). Goal: find blockers after a release, not regression-test logic.

`staging.config.ts` enforces a strict hostname allowlist (`sport-host-staging.web.app`, `sport-host-staging.firebaseapp.com`, `sport-host-staging--<channel>.web.app`, or `localhost`/`127.0.0.1`/`[::1]`) and immediately throws on production hosts (`playessa.com`, `sport-host.web.app`, `sport-host-prod.*`).

## Run
```
npx playwright test -c e2e-staging/staging.config.ts            # all
npx playwright test -c e2e-staging/staging.config.ts -g "staging health"
npm run test:e2e:staging -- -g "staging auth"
npx playwright show-report e2e-staging/report
```

## Env
| var | purpose |
|---|---|
| `STAGING_URL` | override base URL (must match staging/local allowlist) |
| `STAGING_RECAPTCHA_SITE_KEY` | optional public App Check reCAPTCHA site key to verify against the live JS bundle (also falls back to `APP_CHECK_SITE_KEY`; skipped when unset) |
| `STAGING_APPCHECK_DEBUG_TOKEN` | REQUIRED for automated Chrome: reCAPTCHA scores Playwright 0.1, so App Check 403s without it. Create in Firebase console > App Check > Manage debug tokens (staging app only). Never commit. |
| `STAGING_STAFF_EMAIL`, `STAGING_STAFF_PASSWORD`, `STAGING_TOTP_SECRET` | enrolled throwaway staff account for MFA sign-in verification and `support_agent` grant test in `05-mfa-enroll` |
| `STAGING_UNENROLLED_STAFF_EMAIL`, `STAGING_UNENROLLED_STAFF_PASSWORD` | separate un-enrolled throwaway staff account for TOTP enrollment panel test in `05-mfa-enroll` (skipped if `STAFF_MFA_REQUIRED=false`) |
| `STAGING_ALLOW_DESTRUCTIVE_ENROLL` | set to `1` only when using a disposable account in `STAGING_UNENROLLED_STAFF_EMAIL` that is allowed to complete irreversible TOTP enrollment during the test |
| `STAGING_GRANT_TARGET` | dedicated non-public throwaway account (email/phone/UID) for `support_agent` grant test. **NEVER** set to public test account `+84901234567` (blocked by guard) |
| `E2E_TRACE` | set to `1` locally to opt in to failure captures (`trace`/`video` stay `off` whenever `STAGING_APPCHECK_DEBUG_TOKEN` is set; `05-mfa-enroll` always forces `off`) |

## Artifacts & secret hygiene
Playwright `trace`, `screenshot`, and `video` default to `off` so `STAGING_APPCHECK_DEBUG_TOKEN`, `STAGING_STAFF_PASSWORD`, and TOTP secrets / `otpauth://` URIs are not saved to artifacts. `05-mfa-enroll.spec.ts` always forces all three to `off`. Do not share or upload `e2e-staging/results/` or `e2e-staging/report/` in issues or CI artifacts when running with credentials or `E2E_TRACE=1`.

## Revoking staff grants after `05-mfa-enroll`
`callAdminRevokeStaff` sets `platformStaff/<uid>.status = "suspended"` instead of deleting the document, which causes `getMyStaffProfile` to return HTTP `403 permission-denied`. That is why `05-mfa-enroll` refuses `+84901234567` (revoking would break `02-auth`, `03-player-flows`, and `04-staff-guard` permanently until the `platformStaff/<uid>` doc is deleted directly in Firestore). Always use a dedicated throwaway account in `STAGING_GRANT_TARGET` and delete its `platformStaff/<uid>` doc in Firestore if you need to reset it back to a plain player.

## Specs (`-g` prefix)
- `staging health` (01): pages 200 + URL & route-specific content markers (catching SPA `/` fallback), no `pageerror`, no callable >= 400 or App Check failure; optional App Check site key check when `STAGING_RECAPTCHA_SITE_KEY` is set. Also runs in a 390x844 project.
- `staging auth` (02): phone test account (`901234567` / `123456`) via real UI, `/home` (including `LegalGate` if active), bottom nav, reload keeps session, sign-out, callable pages clean.
- `staging player` (03): search lists venues, favourite toggle pinned by `data-testid` and restored in `try/finally`, venue page, favourites/account/clubs/notifications/messages.
- `staging staff guard` (04): non-staff `/admin` awaits `getMyStaffProfile` (200, `staff: null`) and redirects to `/home`; phone-only account has no "Xác thực 2 bước" row (`canEnrollTotp`).
- `staging mfa enroll (manual-gated)` (05): separate un-enrolled vs enrolled staff tests plus dedicated `STAGING_GRANT_TARGET` `support_agent` grant test.
- `staging link google` (06): non-staff account (`901000002`) opens the Google link popup and asserts `prompt=select_account` in the captured `accounts.google.com` URL or the popup URL (Google OAuth requests are aborted; no Google credentials). Closing the popup must leave the button enabled and the account unlinked; `popupHasSelectAccount` is unit-tested in `guard.test.ts` (including cases where it returns false).

## Blocker definition
Any of: callable HTTP >= 400 or App Check failure not in `allow`; blank screen or fallback to `/`; console `pageerror`; App Check site key missing from bundle; auth failure (never reaching `/home` with visible nav). Each failing assertion message starts with `BLOCKER`.

## Reading results
`list` output shows pass/fail. Tests attach redacted `net-failures.json` (status, URL, body snippet). `retries: 1`: a test that passes on retry is flaky/transient (e.g. mid-deploy), flag it anyway.
