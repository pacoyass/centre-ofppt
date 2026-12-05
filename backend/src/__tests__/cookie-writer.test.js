import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * C5 / Stage C — the backend writes no browser cookies for the session.
 *
 * Every browser-facing call is made by the Next server, so the `Set-Cookie`
 * headers this backend used to emit never reached the browser; `persistBackendCookies`
 * copied them across. With that copy gone, a `res.cookie` for an auth token here
 * would be silently dropped and a `res.clearCookie` would be equally inert — so
 * the absence is a contract worth pinning rather than a coincidence.
 *
 * `test.routes.js` is the one documented exception: it is gated on
 * `ENABLE_TEST_ROUTES` and `NODE_ENV !== 'production'`, it exists to hand tokens to
 * tests, and no browser flow reads it.
 */
const SRC = path.resolve(import.meta.dirname, '..');

const DEV_ONLY = 'modules/auth/routes/test.routes.js';

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === '__tests__' ? [] : walk(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });

const AUTH_COOKIE_WRITE =
  /res\.(?:cookie|clearCookie)\(\s*['"`](?:accessToken|refreshToken)['"`]/;

/**
 * The policy modules legitimately *name* the call they replaced in a docblock —
 * `session-policy.js` shows `res.cookie('refreshToken', …)` as usage guidance. A
 * guard that read raw text would match that explanation, so it reads the
 * executable code instead.
 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('the backend emits no session cookie', () => {
  const files = walk(SRC);

  it('finds no auth-token cookie write outside the dev-only test routes', () => {
    const offenders = files
      .filter(
        (file) =>
          path.relative(SRC, file).split(path.sep).join('/') !== DEV_ONLY,
      )
      .filter((file) =>
        AUTH_COOKIE_WRITE.test(stripComments(fs.readFileSync(file, 'utf8'))),
      )
      .map((file) => path.relative(SRC, file));

    expect(offenders).toEqual([]);
  });

  it('still knows what it is looking for', () => {
    // A guard that matches nothing because the pattern rotted would pass forever.
    const devOnly = path.join(SRC, DEV_ONLY);
    expect(AUTH_COOKIE_WRITE.test(fs.readFileSync(devOnly, 'utf8'))).toBe(true);
  });

  it('keeps the token response body the frontend now depends on', () => {
    const controller = fs.readFileSync(
      path.join(SRC, 'modules/auth/controllers/auth.controller.js'),
      'utf8',
    );

    // Each of the five flows that used to set cookies must still return them.
    // The exact payload shape is pinned by the O-4 block below, which counts the
    // deadline's occurrences; here it is only the tokens that matter.
    for (const fragment of ['accessToken,', 'refreshToken,', 'rememberMe,']) {
      expect(controller, `missing ${fragment}`).toContain(fragment);
    }
  });
});

describe('O-4 — the session deadline travels with the tokens', () => {
  const service = fs.readFileSync(
    path.join(SRC, 'modules/auth/services/auth.service.js'),
    'utf8',
  );
  const controller = fs.readFileSync(
    path.join(SRC, 'modules/auth/controllers/auth.controller.js'),
    'utf8',
  );

  it('is returned by every service path that mints a session', () => {
    // login, loginWithOAuth, verifyMfa, refresh, refreshAccessOnly,
    // finalizePasskeyLogin. One missing and that flow silently falls back to
    // `now + 30 days` on the frontend — the exact regression O-4 removes.
    expect(service.match(/sessionExpiresAt:/g) ?? []).toHaveLength(6);
  });

  it('rotates against the parent deadline rather than recomputing one', () => {
    // `refresh` is the path where a recomputed deadline would extend the
    // session; `refreshAccessOnly` must re-stamp the same instant.
    expect(service).toContain('sessionExpiresAt: refreshExpiresAt');
    expect(service).toContain('sessionExpiresAt: storedToken.expiresAt');
  });

  it('is exposed by the responses the frontend reads', () => {
    // Four explicit payloads plus `completeMfaChallenge`, which spreads the
    // service result.
    expect(controller.match(/sessionExpiresAt/g) ?? []).toHaveLength(8);
    expect(controller).toContain('data: { ...result, rememberMe:');
  });
});
