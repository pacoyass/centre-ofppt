import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The public landing page must render during an outage.
 *
 * `verifySession` now throws when the API cannot be reached, which is the right
 * answer for a protected page: it stops empty data being presented as current.
 * But `/` is public - `app/page.jsx:25` reads the session only to choose the
 * workspace link - so throwing there would take a marketing page down for
 * visitors who never had a session.
 *
 * `getSession` is the single call site that degrades instead, and these tests
 * pin both halves: it degrades for this error and propagates everything else.
 */
vi.mock("server-only", () => ({}));

const dal = vi.hoisted(() => ({
  verifySession: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("@/data-access/auth/dal", () => ({
  verifySession: dal.verifySession,
  getUser: dal.getUser,
  getActiveSessions: vi.fn(),
  getActivityLogs: vi.fn(),
  getInvitationStatusDAL: vi.fn(),
  getPasskeys: vi.fn(),
  getSecuritySnapshot: vi.fn(),
}));

vi.mock("@/lib/actions", () => ({ getCsrfConfig: vi.fn() }));
vi.mock("@/lib/config", () => ({ config: { APP_URL: "https://app.test" } }));

import { getSession } from "@/actions/auth-queries";
import { SessionBackendUnavailableError } from "@/lib/auth/session";

beforeEach(() => {
  dal.verifySession.mockReset();
});

describe("the landing page's session probe", () => {
  it("answers null when the API cannot be reached", async () => {
    // The page renders the anonymous experience instead of an error page.
    dal.verifySession.mockRejectedValue(
      new SessionBackendUnavailableError("session-status unreachable"),
    );

    await expect(getSession()).resolves.toBeNull();
  });

  it("answers null when the API answers 5xx", async () => {
    dal.verifySession.mockRejectedValue(
      new SessionBackendUnavailableError("session-status answered 503"),
    );

    await expect(getSession()).resolves.toBeNull();
  });

  it("passes a real session through unchanged", async () => {
    const session = { isAuth: true, userId: "user-1", role: "ADMIN" };
    dal.verifySession.mockResolvedValue(session);

    await expect(getSession()).resolves.toBe(session);
  });

  it("passes an unauthenticated answer through unchanged", async () => {
    // A reachable API saying "not signed in" is an answer, not a failure, and
    // the page relies on the shape rather than on null.
    dal.verifySession.mockResolvedValue({ isAuth: false, userId: null });

    await expect(getSession()).resolves.toEqual({
      isAuth: false,
      userId: null,
    });
  });

  it("does not absorb an unrelated error", async () => {
    // Only the availability error is softened here. A real bug must still
    // surface rather than silently rendering the page as anonymous.
    const bug = new TypeError("cannot read properties of undefined");
    dal.verifySession.mockRejectedValue(bug);

    await expect(getSession()).rejects.toBe(bug);
  });
});
