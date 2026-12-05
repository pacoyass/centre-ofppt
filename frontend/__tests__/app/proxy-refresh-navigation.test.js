/**
 * Regression: a successful token refresh must not bounce the request to /auth/login.
 *
 * The middleware refreshes an expired access token by calling the backend, then
 * decides what to answer. That decision used to look only at `accessSession`,
 * which is by definition null on the request that triggered the refresh — so a
 * refresh that had just succeeded still produced `307 /auth/login`, with the new
 * cookies attached to the redirect. Following it lands on the login page, which
 * sees the now-valid session and redirects straight back to the workspace the
 * user was already on: a client-side navigation that visibly does nothing.
 *
 * These tests drive the real `proxy.js` and assert the response the browser gets,
 * not the shape of the source.
 */

import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import proxy from "../../proxy.js";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
    getAll: () => [],
    set: () => {},
    delete: () => {},
  }),
}));

const SESSION_EXPIRED = [401, { status: "error" }];
const REFRESH_OK = [
  200,
  {
    status: "success",
    data: {
      accessToken: "new.access.token",
      refreshToken: "rotated.refresh.token",
      rememberMe: false,
      user: { userId: "u1", role: "SUPERADMIN", roles: ["SUPERADMIN"] },
    },
  },
];
const REFRESH_REJECTED = [401, { status: "error" }];

const VALID_SESSION = [
  200,
  {
    data: {
      user: {
        id: "u1",
        userId: "u1",
        role: "SUPERADMIN",
        roles: ["SUPERADMIN"],
        email: "probe@example.test",
      },
    },
  },
];

function jsonResponse([status, body]) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Route the middleware's two backend calls to fixed answers. */
function stubBackend({ sessionStatus, refresh }) {
  const fetchMock = vi.fn(async (url) => {
    const href = String(url);
    if (href.includes("/auth/session-status"))
      return jsonResponse(sessionStatus);
    if (href.includes("/auth/refresh")) return jsonResponse(refresh);
    throw new Error(`unexpected backend call: ${href}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function request(path, { cookies, rsc = true } = {}) {
  const headers = new Headers({
    origin: "http://localhost:3000",
    "user-agent": "vitest",
  });
  // A client-side navigation is an RSC request; a hard load is not.
  if (rsc) headers.set("RSC", "1");
  if (cookies) headers.set("cookie", cookies);
  return new NextRequest(`http://localhost:3000${path}`, { headers });
}

function cookieNames(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  return raw.map((entry) => entry.split("=")[0]);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("proxy: expired access token", () => {
  it("forwards the navigation when the refresh succeeds", async () => {
    stubBackend({ sessionStatus: SESSION_EXPIRED, refresh: REFRESH_OK });

    const response = await proxy(
      request("/superadmin/users", { cookies: "refreshToken=old.token" }),
    );

    // The bug: this used to be 307 -> /auth/login.
    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);

    // The freshly minted session must travel with the rendered response.
    const names = cookieNames(response);
    expect(names).toContain("accessToken");
    expect(names).toContain("refreshToken");
  });

  it("still redirects to the login page when the refresh is rejected", async () => {
    stubBackend({ sessionStatus: SESSION_EXPIRED, refresh: REFRESH_REJECTED });

    const response = await proxy(
      request("/superadmin/users", { cookies: "refreshToken=revoked.token" }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/auth/login");
    expect(cookieNames(response)).toContain("accessToken");
  });

  it("redirects when there is no session at all", async () => {
    stubBackend({ sessionStatus: SESSION_EXPIRED, refresh: REFRESH_REJECTED });

    const response = await proxy(request("/superadmin/users"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/auth/login");
  });
});

describe("proxy: healthy session", () => {
  it("passes through without touching the refresh endpoint", async () => {
    const fetchMock = stubBackend({
      sessionStatus: VALID_SESSION,
      refresh: REFRESH_OK,
    });

    const response = await proxy(
      request("/superadmin/users", { cookies: "accessToken=still.valid" }),
    );

    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);
    expect(cookieNames(response)).not.toContain("accessToken");
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes("/auth/refresh"),
      ),
    ).toBe(false);
  });

  it("leaves public routes alone", async () => {
    stubBackend({ sessionStatus: SESSION_EXPIRED, refresh: REFRESH_REJECTED });

    const response = await proxy(request("/", { cookies: null }));

    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);
  });
});
