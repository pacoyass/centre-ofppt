import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The status code is the answer.
 *
 * This endpoint cannot report an unreachable API as a logout - that is the defect
 * it is being fixed for - so `isLoggedIn: false` is reserved for the one case
 * where a reachable API actually rejected the token. Every other failure carries
 * `isLoggedIn: null`, which nothing can read as "logged out".
 */
vi.mock("server-only", () => ({}));

const verifySession = vi.hoisted(() => vi.fn());

vi.mock("@/data-access/auth/dal", () => ({ verifySession }));

import { GET } from "@/app/api/auth/session-check/route";
import { SessionBackendUnavailableError } from "@/lib/auth/session";

const AUTHENTICATED = {
  isAuth: true,
  userId: "user-1",
  role: "ADMIN",
  roles: ["ADMIN"],
};

beforeEach(() => {
  verifySession.mockReset();
});

describe("a session the API confirmed", () => {
  it("answers 200 with isLoggedIn true", async () => {
    verifySession.mockResolvedValue(AUTHENTICATED);

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.isLoggedIn).toBe(true);
    expect(body.role).toBe("ADMIN");
  });
});

describe("a session the API rejected", () => {
  it("answers 200 with isLoggedIn false, and that stays a logout", async () => {
    // The API answered. `isAuth: false` is a real verdict, so the hook is
    // allowed to route the user to login - and must keep doing so.
    verifySession.mockResolvedValue({ isAuth: false, userId: null });

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.isLoggedIn).toBe(false);
  });
});

describe("an API that could not answer", () => {
  it("answers 503 and never isLoggedIn false", async () => {
    verifySession.mockRejectedValue(
      new SessionBackendUnavailableError("session-status unreachable"),
    );

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(503);
    // The important half: `false` here is what bounced a signed-in user to the
    // login page, and nothing in this response may be readable as a logout.
    expect(body.isLoggedIn).toBeNull();
    expect(body.isLoggedIn).not.toBe(false);
    expect(body.reason).toBe("backend_unavailable");
  });

  it("does not leak the underlying cause to the client", async () => {
    verifySession.mockRejectedValue(
      new SessionBackendUnavailableError("session-status unreachable", {
        cause: new Error("connect ECONNREFUSED 127.0.0.1:5000"),
      }),
    );

    const res = await GET();
    const body = await res.json();

    // The caller learns that the backend is unavailable, not where it lives.
    expect(JSON.stringify(body)).not.toContain("127.0.0.1");
    expect(Object.keys(body).sort()).toEqual(["isLoggedIn", "reason"]);
  });
});

describe("an unexpected failure in this route", () => {
  it("answers 500 and is not interpreted as a logout", async () => {
    verifySession.mockRejectedValue(
      new TypeError("cannot read properties of undefined"),
    );

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.isLoggedIn).toBeNull();
    expect(body.reason).toBe("internal_error");
  });
});
