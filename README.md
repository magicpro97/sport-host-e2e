# sport-host-e2e

Playwright smoke suite for Playessa. It tests ONLY the deployed staging site (`https://sport-host-staging.web.app`). It does not build the app or start emulators, and contains no app source.

A hostname allowlist (`e2e-staging/guard.ts`) refuses to run against production hosts. See `e2e-staging/README.md` for specs, env vars and secret hygiene.

## CI
`.github/workflows/staging-smoke.yml` runs every 6h (`schedule`) and on `workflow_dispatch`, on `ubuntu-latest`. It runs specs 01-04 and 06. `05-mfa-enroll` is manual-gated and destructive: never run in CI, and `STAGING_ALLOW_DESTRUCTIVE_ENROLL` is never set. Trace/screenshot/video are off and no artifacts are uploaded.

### Repo secrets (Settings > Secrets and variables > Actions)
| name | needed for |
|---|---|
| `STAGING_APPCHECK_DEBUG_TOKEN` | required; without it the run is skipped with a warning |
| `STAGING_STAFF_EMAIL` | optional, enrolled throwaway staff account |
| `STAGING_STAFF_PASSWORD` | optional, same account |
| `STAGING_TOTP_SECRET` | optional, same account |

Specs 01-04 and 06 use the public phone test accounts and currently read none of the staff secrets; they are wired for future staff checks.

## Local run
```
npm ci
npx playwright install chromium
STAGING_APPCHECK_DEBUG_TOKEN=... npm run test:e2e:staging
npm run typecheck && npm run test:unit   # offline guard checks
```

## Security note
The workflow deliberately has NO `pull_request`, `pull_request_target` or `workflow_run` trigger: this repo is public and the job holds staging credentials, so fork PRs must never be able to execute code with them. Keep it that way. Token permissions are read-only.
