import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Stage D — exactly one CSRF retry, on the retryable rejection only.
 *
 * The rule itself is covered in `csrf-retry.test.js`; this file covers the
 * transport, which is where a retry can go wrong: looping, retrying a request
 * that never carried a token, or retrying a route whose 403 is the origin check
 * rather than a stale token.
 */
vi.mock("server-only", () => ({}));

const mockGetCsrfConfig = vi.hoisted(() => vi.fn());
vi.mock("@/lib/actions", () => ({ getCsrfConfig: mockGetCsrfConfig }));

import { apiRequest } from "@/data-access/api-client";

const TOKEN = "stale-token";
const FRESH = "fresh-token";
const FRESH_COOKIE = "ps-anon-id=abc; ps-csrf-token=fresh-token";

const respond = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const csrfRejection = () =>
  respond(
    { status: "error", code: "EBADCSRFTOKEN", message: "Forbidden" },
    403,
  );

const success = () => respond({ status: "success", data: { ok: true } });

const mutation = (path = "/classes") =>
  apiRequest(path, {
    accessToken: "access",
    method: "POST",
    body: { a: 1 },
    headers: {
      "X-CSRF-Token": TOKEN,
      Cookie: "ps-anon-id=abc; ps-csrf-token=stale",
    },
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  mockGetCsrfConfig.mockResolvedValue({
    csrfToken: FRESH,
    cookieHeader: FRESH_COOKIE,
  });
});

describe("apiRequest — one CSRF retry", () => {
  it("re-handshakes once and retries once on a CSRF rejection", async () => {
    globalThis.fetch
      .mockResolvedValueOnce(csrfRejection())
      .mockResolvedValueOnce(success());

    const result = await mutation();

    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(mockGetCsrfConfig).toHaveBeenCalledTimes(1);

    const retried = globalThis.fetch.mock.calls[1][1];
    expect(retried.headers["X-CSRF-Token"]).toBe(FRESH);
    expect(retried.headers.Cookie).toBe(FRESH_COOKIE);
    // The retry is the caller's result, not the rejection.
    expect(result.ok).toBe(true);
  });

  it("surfaces a second rejection instead of looping", async () => {
    globalThis.fetch
      .mockResolvedValueOnce(csrfRejection())
      .mockResolvedValueOnce(csrfRejection());

    const result = await mutation();

    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(mockGetCsrfConfig).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    expect(result.status).toBe(403);
    expect(result.error.code).toBe("EBADCSRFTOKEN");
  });

  it("does not retry a request that carried no token", async () => {
    // A GET has no CSRF token, so a 403 cannot mean a stale one.
    globalThis.fetch.mockResolvedValueOnce(csrfRejection());

    const result = await apiRequest("/classes", { accessToken: "access" });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(mockGetCsrfConfig).not.toHaveBeenCalled();
    expect(result.status).toBe(403);
  });

  it("does not retry the CSRF-exempt routes", async () => {
    // `/auth/refresh` and `/auth/logout` reject on the origin check; a fresh token
    // cannot fix that, so a retry would only spend a handshake.
    for (const path of ["/auth/refresh", "/auth/logout"]) {
      vi.clearAllMocks();
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(csrfRejection()));

      const result = await mutation(path);

      expect(globalThis.fetch, path).toHaveBeenCalledTimes(1);
      expect(mockGetCsrfConfig, path).not.toHaveBeenCalled();
      expect(result.status).toBe(403);
    }
  });

  it("does not retry a 403 with another code", async () => {
    globalThis.fetch.mockResolvedValueOnce(
      respond(
        { status: "error", code: "FORBIDDEN", message: "Forbidden" },
        403,
      ),
    );

    const result = await mutation();

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(mockGetCsrfConfig).not.toHaveBeenCalled();
    expect(result.status).toBe(403);
  });

  it("returns the original rejection when the re-handshake fails", async () => {
    globalThis.fetch.mockResolvedValueOnce(csrfRejection());
    mockGetCsrfConfig.mockResolvedValue({
      message: "Failed to obtain CSRF token from internal API",
    });

    const result = await mutation();

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(result.status).toBe(403);
    expect(result.error.code).toBe("EBADCSRFTOKEN");
  });
});
