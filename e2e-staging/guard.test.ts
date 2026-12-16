import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STAGING_URL,
  STAGING_LOCALE,
  assertSafeGrantTarget,
  containsPublicTestPhone,
  filterBlockingFailures,
  popupHasSelectAccount,
  redactSensitiveText,
  resolveAppCheckSiteKey,
  resolveCaptureOptions,
  resolveStagingBaseUrl,
  totp,
} from './guard';
import stagingConfig from './staging.config';

describe('resolveStagingBaseUrl', () => {
  it('defaults to sport-host-staging when unset or blank', () => {
    expect(resolveStagingBaseUrl(undefined)).toBe(DEFAULT_STAGING_URL);
    expect(resolveStagingBaseUrl('   ')).toBe(DEFAULT_STAGING_URL);
  });

  it('allows valid staging, preview channel, and local origins', () => {
    expect(resolveStagingBaseUrl('https://sport-host-staging.web.app')).toBe(
      'https://sport-host-staging.web.app',
    );
    expect(resolveStagingBaseUrl('https://sport-host-staging.firebaseapp.com/signin')).toBe(
      'https://sport-host-staging.firebaseapp.com',
    );
    expect(resolveStagingBaseUrl('https://sport-host-staging--pr120-abc.web.app')).toBe(
      'https://sport-host-staging--pr120-abc.web.app',
    );
    expect(resolveStagingBaseUrl('http://localhost:4173')).toBe('http://localhost:4173');
    expect(resolveStagingBaseUrl('http://127.0.0.1:5173')).toBe('http://127.0.0.1:5173');
    expect(resolveStagingBaseUrl('http://[::1]:5173')).toBe('http://[::1]:5173');
  });

  it.each([
    'https://playessa.com',
    'https://www.playessa.com',
    'https://sport-host.web.app',
    'https://sport-host-prod.web.app',
    'https://sport-host-prod.firebaseapp.com',
    'https://other-project.web.app',
    'https://other-project.firebaseapp.com',
    'http://sport-host-staging.web.app',
    'https://sport-host-staging.web.app:8443',
    'https://sport-host-staging.web.app.evil.com',
    'https://sport-host-staging--bad_channel.web.app',
    'https://user:pass@sport-host-staging.web.app',
    'not-a-url',
  ])('rejects disallowed or production URL: %s', (url) => {
    expect(() => resolveStagingBaseUrl(url)).toThrow();
  });
});

describe('resolveCaptureOptions', () => {
  it('disables trace, screenshot, and video by default', () => {
    expect(resolveCaptureOptions({})).toEqual({
      trace: 'off',
      screenshot: 'off',
      video: 'off',
    });
    expect(resolveCaptureOptions({ STAGING_APPCHECK_DEBUG_TOKEN: 'secret-debug' })).toEqual({
      trace: 'off',
      screenshot: 'off',
      video: 'off',
    });
  });

  it('keeps trace and video off when E2E_TRACE=1 is combined with a debug token', () => {
    expect(
      resolveCaptureOptions({ E2E_TRACE: '1', STAGING_APPCHECK_DEBUG_TOKEN: 'secret-debug' }),
    ).toEqual({
      trace: 'off',
      screenshot: 'only-on-failure',
      video: 'off',
    });
  });

  it('enables failure capture when E2E_TRACE=1 and no debug token is set', () => {
    expect(resolveCaptureOptions({ E2E_TRACE: '1' })).toEqual({
      trace: 'retain-on-failure',
      screenshot: 'only-on-failure',
      video: 'retain-on-failure',
    });
  });
});

describe('redactSensitiveText', () => {
  it('masks raw secrets, URL-encoded secrets, query params, and JSON tokens', () => {
    const raw =
      'POST https://example.com/v1/app:exchangeDebugToken?key=AIzaSySecret&debug_token=abc+123 body={"debug_token":"abc+123","password":"pw!","secret":"totp"}';
    const redacted = redactSensitiveText(raw, ['abc+123', 'pw!']);
    expect(redacted).not.toContain('AIzaSySecret');
    expect(redacted).not.toContain('abc+123');
    expect(redacted).not.toContain('pw!');
    expect(redacted).not.toContain('"totp"');
    expect(redacted).toContain('key=[REDACTED]');
    expect(redacted).toContain('debug_token=[REDACTED]');
  });
});

describe('assertSafeGrantTarget & containsPublicTestPhone', () => {
  it.each([
    '+84901234567',
    '+84 901 234 567',
    '0901234567',
    '901234567',
    '901-234-567',
    '+84901000002',
    '0901000002',
    '   ',
  ])('blocks granting staff access to public test account or empty target: %s', (target) => {
    expect(() => assertSafeGrantTarget(target)).toThrow();
  });

  it('allows dedicated non-public throwaway accounts', () => {
    expect(assertSafeGrantTarget('  qa-grant-target@example.com  ')).toBe(
      'qa-grant-target@example.com',
    );
    expect(assertSafeGrantTarget('+84988777666')).toBe('+84988777666');
  });

  it('detects public test phone in detail text regardless of formatting', () => {
    expect(containsPublicTestPhone('Phone: +84 901 234 567')).toBe(true);
    expect(containsPublicTestPhone('Phone: +84 988 777 666')).toBe(false);
  });
});

describe('filterBlockingFailures', () => {
  it('flags callable 400/401/403/404/500/503 and App Check errors while respecting allowlist', () => {
    const failures = [
      { status: 400, url: 'https://asia-southeast1-app.cloudfunctions.net/badArgs', body: '', kind: 'callable' as const },
      { status: 404, url: 'https://asia-southeast1-app.cloudfunctions.net/missingFn', body: '', kind: 'callable' as const },
      { status: 500, url: 'https://asia-southeast1-app.cloudfunctions.net/crashFn', body: '', kind: 'callable' as const },
      { status: 503, url: 'https://asia-southeast1-app.cloudfunctions.net/coldStart', body: '', kind: 'callable' as const },
      { status: 403, url: 'https://asia-southeast1-app.cloudfunctions.net/allowedFn', body: '', kind: 'callable' as const },
      { status: 403, url: 'https://content-firebaseappcheck.googleapis.com/v1/x', body: '', kind: 'appcheck' as const },
    ];
    const blocked = filterBlockingFailures(failures, ['allowedFn']);
    expect(blocked.map((f) => `${f.kind}:${f.status}`)).toEqual([
      'callable:400',
      'callable:404',
      'callable:500',
      'callable:503',
      'appcheck:403',
    ]);
  });
});

describe('resolveAppCheckSiteKey', () => {
  it('reads STAGING_RECAPTCHA_SITE_KEY or APP_CHECK_SITE_KEY and returns null when unset', () => {
    expect(resolveAppCheckSiteKey({})).toBeNull();
    expect(resolveAppCheckSiteKey({ STAGING_RECAPTCHA_SITE_KEY: '  site-key-1  ' })).toBe(
      'site-key-1',
    );
    expect(resolveAppCheckSiteKey({ APP_CHECK_SITE_KEY: 'site-key-2' })).toBe('site-key-2');
  });
});

describe('totp', () => {
  it('matches RFC 6238 SHA-1 test vectors and handles whitespace, lowercase, and padding', () => {
    // RFC 6238 Appendix B SHA-1 test secret "12345678901234567890" -> Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
    const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(totp(rfcSecret, 59 * 1000)).toBe('287082');
    expect(totp(rfcSecret, 1111111109 * 1000)).toBe('081804');
    expect(totp(' gezd gnbv gy3t qojq gezd gnbv gy3t qojq==== ', 59 * 1000)).toBe('287082');
  });

  it.each(['', '   ', 'A', '====', 'GEZD-GNBV', 'GEZD0189', 'GEZD=GNBV', 'GEZD!GNBV'])(
    'rejects invalid or too-short Base32 secret: %j',
    (badSecret) => {
      expect(() => totp(badSecret, 59 * 1000)).toThrow();
    },
  );
});

describe('popupHasSelectAccount', () => {
  it('detects prompt=select_account in the Google OAuth query', () => {
    expect(
      popupHasSelectAccount(
        'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&prompt=select_account',
      ),
    ).toBe(true);
  });

  it('detects select_account inside handler customParameters', () => {
    const customParameters = JSON.stringify({ prompt: 'select_account' });
    expect(
      popupHasSelectAccount(
        `https://sport-host-staging.web.app/__/auth/handler?customParameters=${encodeURIComponent(customParameters)}`,
      ),
    ).toBe(true);
  });

  it('rejects prompt=consent', () => {
    expect(
      popupHasSelectAccount(
        'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&prompt=consent',
      ),
    ).toBe(false);
  });

  it('rejects a URL without a prompt parameter', () => {
    expect(
      popupHasSelectAccount('https://accounts.google.com/o/oauth2/v2/auth?client_id=x'),
    ).toBe(false);
  });

  it('rejects a malformed URL', () => {
    expect(popupHasSelectAccount('not a url')).toBe(false);
  });

  const handler = (customParameters: string) =>
    `https://sport-host-staging.web.app/__/auth/handler?customParameters=${encodeURIComponent(customParameters)}`;

  it('accepts select_account among other customParameters keys', () => {
    expect(popupHasSelectAccount(handler('{"prompt":"select_account","login_hint":"x"}'))).toBe(
      true,
    );
  });

  it('rejects customParameters with prompt=consent', () => {
    expect(popupHasSelectAccount(handler('{"prompt":"consent"}'))).toBe(false);
  });

  it('rejects select_account under a non-prompt customParameters key', () => {
    expect(popupHasSelectAccount(handler('{"foo":"select_account"}'))).toBe(false);
  });

  it('rejects non-JSON customParameters', () => {
    expect(popupHasSelectAccount(handler('select_account'))).toBe(false);
  });
});

describe('staging.config locale', () => {
  it('pins a Vietnamese browser locale so the Vietnamese selectors match', () => {
    expect(STAGING_LOCALE.toLowerCase().startsWith('vi')).toBe(true);
    expect(stagingConfig.use?.locale).toBe(STAGING_LOCALE);
  });

  it('no project overrides the locale', () => {
    for (const project of stagingConfig.projects ?? []) {
      expect(project.use?.locale ?? STAGING_LOCALE, `project ${project.name}`).toBe(STAGING_LOCALE);
    }
  });
});
