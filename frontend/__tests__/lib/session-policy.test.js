import { describe, expect, it } from "vitest";

import {
  ACCESS_TOKEN_COOKIE_MS,
  REMEMBERED_SESSION_MS,
  SESSION_ONLY_MS,
  sessionCookieAttributes,
  sessionLifetimeMs,
} from "@/lib/auth/session-policy";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

describe("frontend session policy", () => {
  it("mirrors the backend lifetimes exactly", () => {
    // backend/src/modules/auth/session-policy.js — remembered 30d, else 12h.
    // A drift between the two files is what made "remember me" off behave like
    // a 2-hour persistent cookie while the refresh token was minted for 7 days.
    expect(REMEMBERED_SESSION_MS).toBe(30 * DAY_MS);
    expect(SESSION_ONLY_MS).toBe(12 * HOUR_MS);
    expect(sessionLifetimeMs(true)).toBe(30 * DAY_MS);
    expect(sessionLifetimeMs(false)).toBe(12 * HOUR_MS);
    // The access-token cookie mirrors `TOKEN_ACCESS_TTL` (10m, DEC-6 `T1`), not
    // its old 15m value: the cookie may outlive the token, never the reverse.
    expect(ACCESS_TOKEN_COOKIE_MS).toBe(10 * 60 * 1000);
  });

  it("writes no expiry at all when the box is not ticked", () => {
    // `{}` is what makes `cookieStore.set` / `response.cookies.set` emit a
    // session cookie the browser drops on close.
    expect(sessionCookieAttributes(false)).toEqual({});
    expect(sessionCookieAttributes(null)).toEqual({});
    expect(sessionCookieAttributes(undefined)).toEqual({});
  });

  it("writes the session row's own deadline for a remembered session", () => {
    // O-4: the deadline comes from the server, not from `now + 30 days`. A
    // rotation inherits its parent's instant, so re-stamping a fresh window is
    // exactly the bug this replaced.
    const deadline = new Date("2026-12-20T10:00:00.000Z");
    const attributes = sessionCookieAttributes(true, deadline);

    expect(Object.keys(attributes)).toEqual(["expires"]);
    expect(attributes.expires.getTime()).toBe(deadline.getTime());
  });

  it("accepts the deadline as the ISO string the API returns", () => {
    const attributes = sessionCookieAttributes(
      true,
      "2026-12-20T10:00:00.000Z",
    );

    expect(attributes.expires.toISOString()).toBe("2026-12-20T10:00:00.000Z");
  });

  it("never extends the window when the deadline is unchanged", () => {
    // The property that matters: re-stamping the same row must produce the same
    // instant, however many times it happens.
    const deadline = "2026-12-20T10:00:00.000Z";
    const first = sessionCookieAttributes(true, deadline).expires.getTime();
    const later = sessionCookieAttributes(true, deadline).expires.getTime();

    expect(later).toBe(first);
  });

  it("falls back to the remembered span when no deadline is supplied", () => {
    // Only correct at login, where the row was just created with that span. Every
    // caller passes a deadline, and `auth-features.test.js` pins that.
    const before = Date.now();
    const { expires } = sessionCookieAttributes(true);
    const after = Date.now();

    expect(expires.getTime()).toBeGreaterThanOrEqual(before + 30 * DAY_MS);
    expect(expires.getTime()).toBeLessThanOrEqual(after + 30 * DAY_MS);
  });
});
