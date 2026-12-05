import { describe, expect, it } from 'vitest';

import { parseExpiration } from '../../../core/utils/auth.js';
import {
  REMEMBERED_SESSION_MS,
  refreshTokenTtl,
  SESSION_ONLY_MS,
  sessionCookieAttributes,
  sessionExpiresAt,
  sessionLifetimeMs,
} from '../session-policy.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe('auth session policy', () => {
  it('remembered sessions last 30 days, session-only lasts 12 hours', () => {
    expect(sessionLifetimeMs(true)).toBe(30 * DAY_MS);
    expect(sessionLifetimeMs(false)).toBe(12 * HOUR_MS);
    expect(REMEMBERED_SESSION_MS).toBe(30 * DAY_MS);
    expect(SESSION_ONLY_MS).toBe(12 * HOUR_MS);
  });

  it('declares a refresh token lifetime for both modes', () => {
    expect(refreshTokenTtl(true)).toBe('30d');
    expect(refreshTokenTtl(false)).toBe('12h');
  });

  it.each([
    [true, 30 * DAY_MS],
    [false, 12 * HOUR_MS],
  ])('keeps the refresh token, the cookie and the stored session in step (rememberMe=%s)', (rememberMe, expectedMs) => {
    // The invariant that was broken before this module: the token used to be
    // minted with the `TOKEN_REFRESH_TTL` fallback (7d) while the cookie and
    // the database row died after 2h, so the token outlived its own session.
    const tokenMs = parseExpiration(refreshTokenTtl(rememberMe)) * 1000;

    expect(tokenMs).toBe(expectedMs);
    expect(sessionExpiresAt(rememberMe, 0).getTime()).toBe(expectedMs);
    expect(sessionCookieAttributes(rememberMe).maxAge ?? expectedMs).toBe(
      expectedMs,
    );
  });

  it('omits every expiry attribute when the box is not ticked', () => {
    // No maxAge/expires is what makes the browser drop the cookie on close.
    expect(sessionCookieAttributes(false)).toEqual({});
  });

  it('returns a persistent cookie for a remembered session', () => {
    expect(sessionCookieAttributes(true)).toEqual({
      maxAge: 30 * DAY_MS,
    });
  });

  it('stamps the stored session expiry from the given instant', () => {
    const now = 1_700_000_000_000;

    expect(sessionExpiresAt(false, now).getTime()).toBe(now + 12 * HOUR_MS);
    expect(sessionExpiresAt(true, now).getTime()).toBe(now + 30 * DAY_MS);
  });
});
