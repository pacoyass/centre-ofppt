import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The user-list filter wire, from the DAL's side.
 *
 * `getUsersDAL` is the only place the three boolean filters become a query
 * string. Two properties matter and neither is obvious from reading the UI:
 *
 * 1. **`false` is a value, not an absence.** The check is
 *    `value !== null && value !== undefined`, not truthiness, so
 *    `mfaEnabled: false` survives into `?mfaEnabled=false`. A `if (value)` here
 *    would silently drop exactly the filter the attention band links with, and
 *    the page would look filtered while showing everything.
 * 2. **`null` is "no filter".** Unset must not become `?mfaEnabled=null`, which
 *    the backend's `parseUserListFilters` would read as a malformed value and
 *    widen - the right outcome, but by accident.
 *
 * Both are pinned here because the band's links depend on them:
 * `?mfaEnabled=false` and `?emailVerified=false`.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/actions", () => ({ getCsrfConfig: vi.fn() }));
vi.mock("@/lib/config", () => ({
  config: { API_BASE_URL: "http://api.test" },
}));
vi.mock("@/data-access/auth/dal", () => ({ verifySession: vi.fn() }));

const { verifySession } = await import("@/data-access/auth/dal");
const { getUsersDAL } = await import("@/data-access/superadmin/dal");

/** The query string of the request the DAL actually made. */
const sentQuery = () => {
  const [url] = fetch.mock.calls[fetch.mock.calls.length - 1];
  return new URL(url).searchParams;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  verifySession.mockResolvedValue({ isAuth: true, accessToken: "token" });
  fetch.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        users: [],
        pagination: { total: 0, pages: 0, page: 1, limit: 50 },
      },
    }),
  });
});

describe("the boolean filters survive serialisation", () => {
  it("sends mfaEnabled=false rather than dropping it", async () => {
    await getUsersDAL({ page: 1, limit: 50, filters: { mfaEnabled: false } });

    expect(sentQuery().get("mfaEnabled")).toBe("false");
  });

  it("sends mfaEnabled=true", async () => {
    await getUsersDAL({ page: 1, limit: 50, filters: { mfaEnabled: true } });

    expect(sentQuery().get("mfaEnabled")).toBe("true");
  });

  it("sends emailVerified=false, the other band destination", async () => {
    await getUsersDAL({
      page: 1,
      limit: 50,
      filters: { emailVerified: false },
    });

    expect(sentQuery().get("emailVerified")).toBe("false");
  });

  it("omits a filter that was not chosen", async () => {
    await getUsersDAL({
      page: 1,
      limit: 50,
      filters: { mfaEnabled: null, emailVerified: undefined, isActive: null },
    });

    const query = sentQuery();
    // Absent, not the string "null": the backend reads an unparsable value as
    // "no filter", so an emitted null would work by accident rather than by
    // contract.
    expect(query.has("mfaEnabled")).toBe(false);
    expect(query.has("emailVerified")).toBe(false);
    expect(query.has("isActive")).toBe(false);
  });

  it("combines a boolean filter with the pagination it was asked for", async () => {
    await getUsersDAL({ page: 3, limit: 50, filters: { mfaEnabled: false } });

    const query = sentQuery();
    expect(query.get("page")).toBe("3");
    expect(query.get("limit")).toBe("50");
    expect(query.get("mfaEnabled")).toBe("false");
  });
});
