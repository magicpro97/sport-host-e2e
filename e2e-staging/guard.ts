import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';

export const DEFAULT_STAGING_URL = 'https://sport-host-staging.web.app';
/** Browser locale for every staging spec: the specs match Vietnamese UI text. */
export const STAGING_LOCALE = 'vi-VN';
export const TEST_PHONE = '901234567';
export const TEST_OTP = '123456';
/** Second public staging test phone: a plain player, never platformStaff. Spec 04 signs in with it. */
export const NON_STAFF_PHONE = '901000002';
export const NON_STAFF_OTP = '246810';

export type NetFailure = {
  status: number;
  url: string;
  body: string;
  kind: 'callable' | 'appcheck';
};

export type CaptureOptions = {
  trace: 'off' | 'retain-on-failure';
  screenshot: 'off' | 'only-on-failure';
  video: 'off' | 'retain-on-failure';
};

const STAGING_PREVIEW_HOST = /^sport-host-staging--[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.web\.app$/;
const ALLOWED_STAGING_HOSTS = new Set([
  'sport-host-staging.web.app',
  'sport-host-staging.firebaseapp.com',
]);
const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Validates STAGING_URL against a strict staging/local allowlist so the suite can
 * never accidentally target production hosts (e.g. playessa.com, sport-host.web.app,
 * or sport-host-prod.*).
 */
export function resolveStagingBaseUrl(rawUrl?: string): string {
  const candidate = rawUrl?.trim() || DEFAULT_STAGING_URL;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error(`Invalid STAGING_URL "${candidate}"`);
  }
  if (url.username || url.password) {
    throw new Error('STAGING_URL must not contain credentials');
  }

  const host = url.hostname.toLowerCase();
  const isAllowedStaging =
    url.protocol === 'https:' &&
    url.port === '' &&
    (ALLOWED_STAGING_HOSTS.has(host) || STAGING_PREVIEW_HOST.test(host));
  const isAllowedLocal =
    (url.protocol === 'http:' || url.protocol === 'https:') && ALLOWED_LOCAL_HOSTS.has(host);

  if (!isAllowedStaging && !isAllowedLocal) {
    throw new Error(
      `Refusing to run staging E2E against disallowed host "${url.origin}". Allowed: sport-host-staging.web.app, sport-host-staging.firebaseapp.com, sport-host-staging--<channel>.web.app (https), or localhost/127.0.0.1/[::1].`,
    );
  }

  return url.origin;
}

/**
 * Disables Playwright trace/screenshot/video capture by default so debug tokens,
 * passwords, and TOTP secrets are not persisted to artifacts on failure.
 */
export function resolveCaptureOptions(env: Record<string, string | undefined>): CaptureOptions {
  if (env.E2E_TRACE !== '1') {
    return { trace: 'off', screenshot: 'off', video: 'off' };
  }
  if (env.STAGING_APPCHECK_DEBUG_TOKEN?.trim()) {
    return { trace: 'off', screenshot: 'only-on-failure', video: 'off' };
  }
  return {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  };
}

/** Redacts secret values, query keys/tokens, and sensitive JSON fields from failure logs. */
export function redactSensitiveText(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text;
  for (const rawSecret of secrets) {
    const secret = rawSecret?.trim();
    if (!secret) continue;
    out = out.split(secret).join('[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded && encoded !== secret) {
      out = out.split(encoded).join('[REDACTED]');
    }
  }
  out = out.replace(/([?&](?:key|token|debug_token)=)[^&\s"'<>]+/gi, '$1[REDACTED]');
  out = out.replace(/("(?:debug_token|token|password|secret)"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2');
  return out;
}

/** Rejects granting staff access to the public staging test phone account. */
export function assertSafeGrantTarget(rawTarget: string): string {
  const trimmed = rawTarget.trim();
  if (!trimmed) {
    throw new Error('STAGING_GRANT_TARGET must not be empty.');
  }
  const digits = trimmed.replace(/\D/g, '');
  if (
    [TEST_PHONE, NON_STAFF_PHONE].some((p) => digits === p || digits === `0${p}` || digits === `84${p}`)
  ) {
    throw new Error(
      `Refusing to grant staff role to public test account (${trimmed}). Use a dedicated non-public throwaway account in STAGING_GRANT_TARGET.`,
    );
  }
  return trimmed;
}

/** Detects whether text (e.g. admin user detail output) refers to the public staging test phone. */
export function containsPublicTestPhone(text: string): boolean {
  return text.replace(/\D/g, '').includes(TEST_PHONE);
}

/**
 * True when a Google OAuth popup URL requests `prompt=select_account`, either as the
 * Google query parameter or as `prompt` in the auth handler's JSON `customParameters`.
 * Malformed URLs return false so the popup assertion cannot pass vacuously.
 */
export function popupHasSelectAccount(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.searchParams.get('prompt') === 'select_account') return true;
  const customParameters = parsed.searchParams.get('customParameters');
  if (customParameters === null) return false;
  try {
    const custom: unknown = JSON.parse(customParameters);
    return (
      typeof custom === 'object' &&
      custom !== null &&
      'prompt' in custom &&
      custom.prompt === 'select_account'
    );
  } catch {
    return false;
  }
}

/** Resolves the public App Check reCAPTCHA site key from env without hardcoding. */
export function resolveAppCheckSiteKey(env: Record<string, string | undefined>): string | null {
  const value = (env.STAGING_RECAPTCHA_SITE_KEY ?? env.APP_CHECK_SITE_KEY ?? '').trim();
  return value || null;
}

/** Flags any un-allowlisted App Check failure or callable HTTP >= 400 response. */
export function filterBlockingFailures(
  failures: readonly NetFailure[],
  allow: readonly string[] = [],
): NetFailure[] {
  return failures.filter(
    (f) => !allow.some((a) => f.url.includes(a)) && (f.kind === 'appcheck' || f.status >= 400),
  );
}

/** RFC 6238 TOTP: SHA1, 30s, 6 digits with strict Base32 input validation. */
export function totp(base32Secret: string, now = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = base32Secret.replace(/\s+/g, '').replace(/=+$/, '').toUpperCase();
  if (!cleaned) {
    throw new Error('TOTP secret must not be empty');
  }
  let bits = '';
  for (const c of cleaned) {
    const idx = alphabet.indexOf(c);
    if (idx < 0) {
      throw new Error(`Invalid base32 character in TOTP secret: "${c}"`);
    }
    bits += idx.toString(2).padStart(5, '0');
  }
  const byteChunks = bits.match(/.{8}/g);
  if (!byteChunks?.length) {
    throw new Error('TOTP secret is too short to decode key bytes');
  }
  const key = Buffer.from(byteChunks.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  const code = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}
