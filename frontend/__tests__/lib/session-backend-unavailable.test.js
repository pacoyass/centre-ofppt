import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The API being unreachable is not the same as the session being over.
 *
 * `decrypt` used to answer `null` for both, so the information was gone before
 * anything could act on it: the session-check route reported a logout and the
 * hook bounced a signed-in user to the login page during a backend blip. The
 * three outcomes now travel separately, and these tests pin which failure turns
 * into which one - because the whole point is that they must not be conflated
 * again.
 *
 * `verifyAccessToken` is the deliberate exception and has its own block below.
 */
vi.mock("server-only", () => ({}));

const cookieStore = vi.hoisted(() => ({
  entries: new Map(),
  set: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name) => {
      const value = cookieStore.entries.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: cookieStore.set,
    delete: cookieStore.delete,
  }),
}));

import {
  decrypt,
  refreshAccessOnly,
  SessionBackendUnavailableError,
  verifyAccessToken,
} from "@/lib/auth/session";

const TOKEN = "v4.public.raw-token-value";

/** The shape `fetch` returns, with only what the code under test reads. */
const answered = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

/** The shape of a resolved backend session-status response. */
const SESSION_BODY = {
  data: {
    user: { id: "user-1", role: "ADMIN", exp: "2099-01-01T00:00:00.000Z" },
  },
};

let fetchMock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  cookieStore.entries.clear();
  cookieStore.set.mockClear();
  cookieStore.delete.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("decrypt tells the three outcomes apart", () => {
  it("throws when the API cannot be reached at all", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await expect(decrypt(TOKEN)).rejects.toBeInstanceOf(
      SessionBackendUnavailableError,
    );
  });

  it.each([503, 500, 502])("throws when the API answers %i", async (status) => {
    fetchMock.mockResolvedValue(answered(status, {}));

    await expect(decrypt(TOKEN)).rejects.toBeInstanceOf(
      SessionBackendUnavailableError,
    );
  });

  it.each([
    401, 403, 400,
  ])("returns null when the API rejects the token with %i", async (status) => {
    // A reachable API answering 4xx is a verdict on the token. That is the
    // existing meaning of `null` and it must stay a logout.
    fetchMock.mockResolvedValue(answered(status, { status: "error" }));

    await expect(decrypt(TOKEN)).resolves.toBeNull();
  });

  it("returns the user when the API accepts the token", async () => {
    fetchMock.mockResolvedValue(answered(200, SESSION_BODY));

    await expect(decrypt(TOKEN)).resolves.toEqual(SESSION_BODY.data.user);
  });

  it("throws when a 200 body cannot be read", async () => {
    // A broken API, not a verdict on the token: keep the session.
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token < in JSON");
      },
    });

    await expect(decrypt(TOKEN)).rejects.toBeInstanceOf(
      SessionBackendUnavailableError,
    );
  });

  it("treats a 200 with no user as invalid rather than unavailable", async () => {
    fetchMock.mockResolvedValue(answered(200, { data: {} }));

    await expect(decrypt(TOKEN)).resolves.toBeNull();
  });

  it("does not call the API when there is no token", async () => {
    await expect(decrypt(undefined)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("carries no token into the error text", async () => {
    // The error travels into logs. It must not be a place a credential can leak.
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const error = await decrypt(TOKEN).catch((thrown) => thrown);

    expect(error.message).not.toContain(TOKEN);
    expect(error.reason).toBe("session-status unreachable");
  });
});

describe("refreshAccessOnly stops swallowing an unreachable API", () => {
  beforeEach(() => {
    cookieStore.entries.set("refreshToken", "v4.local.raw-refresh-token");
  });

  it("throws when the API cannot be reached", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await expect(refreshAccessOnly()).rejects.toBeInstanceOf(
      SessionBackendUnavailableError,
    );
  });

  it("throws when the API answers 5xx", async () => {
    fetchMock.mockResolvedValue(answered(503, {}));

    await expect(refreshAccessOnly()).rejects.toBeInstanceOf(
      SessionBackendUnavailableError,
    );
  });

  it("keeps the existing shape when the API refuses the session", async () => {
    // 401 from a reachable API: the session really cannot be renewed. Callers
    // branch on `success`, so this must not become a thrown error.
    fetchMock.mockResolvedValue(answered(401, { status: "error" }));

    await expect(refreshAccessOnly()).resolves.toMatchObject({
      success: false,
    });
  });

  it("reports a missing refresh cookie without asking the API", async () => {
    cookieStore.entries.clear();

    await expect(refreshAccessOnly()).resolves.toEqual({
      success: false,
      error: "No refresh token",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws when the refreshed token cannot be verified because the API is down", async () => {
    // The refresh succeeded, then the follow-up verify could not be made. Still
    // not a logout.
    fetchMock
      .mockResolvedValueOnce(
        answered(200, {
          status: "success",
          data: { accessToken: "v4.public.new" },
        }),
      )
      .mockRejectedValueOnce(new TypeError("fetch failed"));

    await expect(refreshAccessOnly()).rejects.toBeInstanceOf(
      SessionBackendUnavailableError,
    );
  });
});

describe("verifyAccessToken keeps the middleware's contract", () => {
  it("answers null instead of throwing when the API is unreachable", async () => {
    // `proxy.js:125` and `actions/auth.js:292` both call this outside a `try`.
    // Letting the error through would turn every navigation during an outage
    // into an unhandled rejection - a wider change than this work covers.
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await expect(verifyAccessToken(TOKEN)).resolves.toBeNull();
  });

  it("still answers null for a rejected token", async () => {
    fetchMock.mockResolvedValue(answered(401, {}));

    await expect(verifyAccessToken(TOKEN)).resolves.toBeNull();
  });

  it("still answers the user for a valid token", async () => {
    fetchMock.mockResolvedValue(answered(200, SESSION_BODY));

    await expect(verifyAccessToken(TOKEN)).resolves.toEqual(
      SESSION_BODY.data.user,
    );
  });

  // Not covered here, deliberately: that the catch is narrow enough to let a
  // *non*-availability error through. `decrypt` currently has exactly one throw
  // path - every `fetch` rejection is wrapped, and the only other exits are
  // `null` - so no input makes this boundary absorb something it should not, and
  // a test asserting otherwise would be asserting against a case that cannot
  // occur. The guard is defensive; the comment on `verifyAccessToken` records
  // why, and a mutation that widened the catch would not be caught here.
});

describe("an unreachable API never touches the cookies", () => {
  it("does not clear them while verifying", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await decrypt(TOKEN).catch(() => {});

    expect(cookieStore.delete).not.toHaveBeenCalled();
    expect(cookieStore.set).not.toHaveBeenCalled();
  });

  it("does not clear them while refreshing", async () => {
    // This is what makes the bounce recoverable: the tokens are still there
    // when the API comes back, so the user is signed in again rather than
    // logged out for good.
    cookieStore.entries.set("refreshToken", "v4.local.raw-refresh-token");
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    await refreshAccessOnly().catch(() => {});

    expect(cookieStore.delete).not.toHaveBeenCalled();
    expect(cookieStore.set).not.toHaveBeenCalled();
  });
});
