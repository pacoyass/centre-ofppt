import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `getRolesDAL` — a failed read and an empty platform are different answers.
 *
 * This matters on four screens. `/superadmin/roles` renders its list from this,
 * and the platform overview derives the "Teaching accounts" figure from the
 * TEACHER row: if a failed request answered `[]`, the roles screen would say
 * "No roles yet" and the overview would lose the only number it can draw from
 * the distribution. The contract pinned here is:
 *
 *   `null` — the read did not happen (no session, non-ok response, unreadable
 *            payload, thrown fetch).
 *   `[]`   — the read succeeded and the platform has no roles.
 *   rows   — the read succeeded.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: () => "vitest" }),
}));
vi.mock("@/lib/config", () => ({
  config: { API_BASE_URL: "http://api.test" },
}));
vi.mock("@/lib/actions", () => ({ getCsrfConfig: () => ({}) }));

const { verifySessionMock } = vi.hoisted(() => ({
  verifySessionMock: vi.fn(),
}));
vi.mock("@/data-access/auth/dal", () => ({
  verifySession: verifySessionMock,
}));

/** Fresh module per test, so the `cache()` wrapper starts empty. */
const loadGetRolesDAL = async () => {
  vi.resetModules();
  return (await import("@/data-access/superadmin/dal")).getRolesDAL;
};

const AUTHENTICATED = { isAuth: true, accessToken: "token" };

const response = (body) => ({
  ok: true,
  status: 200,
  json: async () => body,
});

beforeEach(() => {
  verifySessionMock.mockReset();
  verifySessionMock.mockResolvedValue(AUTHENTICATED);
  vi.unstubAllGlobals();
});

describe("getRolesDAL — failure is null, never an empty list", () => {
  it("returns null when there is no session", async () => {
    verifySessionMock.mockResolvedValue({ isAuth: false });
    const getRolesDAL = await loadGetRolesDAL();

    expect(await getRolesDAL()).toBeNull();
  });

  it("returns null on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })),
    );
    const getRolesDAL = await loadGetRolesDAL();

    expect(await getRolesDAL()).toBeNull();
  });

  it("returns null when the request throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const getRolesDAL = await loadGetRolesDAL();

    expect(await getRolesDAL()).toBeNull();
  });

  it("returns null when the payload carries no role list", async () => {
    // A malformed payload is a failed read, not an empty platform.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response({ data: { roles: [] } })),
    );
    const getRolesDAL = await loadGetRolesDAL();

    expect(await getRolesDAL()).toBeNull();
  });
});

describe("getRolesDAL — a successful read is an array", () => {
  it("returns an empty array when the platform has no roles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response({ data: [] })),
    );
    const getRolesDAL = await loadGetRolesDAL();

    expect(await getRolesDAL()).toEqual([]);
  });

  it("maps the role rows through the DTO", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response({
          data: [
            {
              id: "r1",
              name: "TEACHER",
              _count: { permissions: 2, assignments: 3 },
            },
            { id: "r2", name: "ADMIN" },
          ],
        }),
      ),
    );
    const getRolesDAL = await loadGetRolesDAL();

    const roles = await getRolesDAL();

    expect(roles).toHaveLength(2);
    expect(roles[0]).toMatchObject({
      id: "r1",
      name: "TEACHER",
      assignmentCount: 3,
    });
    // A role the backend did not count reports null, not zero - the DTO's own
    // contract, re-asserted here because this route feeds a rendered figure.
    expect(roles[1].assignmentCount).toBeNull();
  });
});
