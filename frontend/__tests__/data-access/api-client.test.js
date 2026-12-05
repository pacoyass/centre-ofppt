import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Roadmap item 1.6 — the shared data-access API client.
 *
 * `system_architecture.md` § 3 specifies the helper; these tests cover the
 * documented success/error envelopes, request construction, the `no-store`
 * default, the auth-header contract, network and unexpected-response failures,
 * and the guarantee that a Decimal is never routed through floating point.
 */

vi.mock("server-only", () => ({}));

import {
  ApiError,
  apiRequest,
  buildApiUrl,
  DEFAULT_CACHE,
} from "@/data-access/api-client";
import { config } from "@/lib/config";

const TOKEN = "test-access-token";
const BASE = config.API_BASE_URL;

const successBody = (data, message) => ({
  status: "success",
  data,
  ...(message === undefined ? {} : { message }),
});

const errorBody = (message, code) => ({
  status: "error",
  message,
  ...(code === undefined ? {} : { code }),
});

function respond(body, { status = 200, notJson = false } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: notJson
      ? async () => {
          throw new SyntaxError("Unexpected token < in JSON");
        }
      : async () => body,
  };
}

const source = () =>
  readFileSync(
    path.resolve(import.meta.dirname, "..", "../data-access/api-client.js"),
    "utf8",
  );

const codeOnly = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("request construction", () => {
  it("joins the resource path to the configured backend base URL", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({ items: [] })));

    await apiRequest("/classes", { accessToken: TOKEN });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch.mock.calls[0][0]).toBe(`${BASE}/classes`);
  });

  it("accepts a path without a leading slash", () => {
    expect(buildApiUrl("classes")).toBe(`${BASE}/classes`);
    expect(buildApiUrl("/classes")).toBe(`${BASE}/classes`);
  });

  it("defaults to GET with a no-store cache", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({})));

    await apiRequest("/classes", { accessToken: TOKEN });

    const options = globalThis.fetch.mock.calls[0][1];
    expect(options.method).toBe("GET");
    expect(options.cache).toBe(DEFAULT_CACHE);
    expect(options.cache).toBe("no-store");
    expect(options.body).toBeUndefined();
  });

  it("allows the caller to override the cache policy", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({})));

    await apiRequest("/classes", { accessToken: TOKEN, cache: "force-cache" });

    expect(globalThis.fetch.mock.calls[0][1].cache).toBe("force-cache");
  });

  it("injects the app's Bearer token only when a token is supplied", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({})));

    await apiRequest("/classes", { accessToken: TOKEN });
    expect(globalThis.fetch.mock.calls[0][1].headers.Authorization).toBe(
      `Bearer ${TOKEN}`,
    );

    await apiRequest("/classes");
    expect(
      globalThis.fetch.mock.calls[1][1].headers.Authorization,
    ).toBeUndefined();
  });

  it("sends and content-types a JSON body on a mutation", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({ id: "c-1" })));

    await apiRequest("/classes", {
      accessToken: TOKEN,
      method: "POST",
      body: { name: "Réseaux 1" },
    });

    const options = globalThis.fetch.mock.calls[0][1];
    expect(options.method).toBe("POST");
    expect(options.headers["Content-Type"]).toBe("application/json");
    expect(options.body).toBe(JSON.stringify({ name: "Réseaux 1" }));
  });

  it("forwards an abort signal", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({})));
    const controller = new AbortController();

    await apiRequest("/classes", {
      accessToken: TOKEN,
      signal: controller.signal,
    });

    expect(globalThis.fetch.mock.calls[0][1].signal).toBe(controller.signal);
  });
});

describe("success envelope", () => {
  it("unwraps the documented data payload", async () => {
    globalThis.fetch.mockResolvedValue(
      respond(successBody({ items: [{ id: "c-1" }], total: 1 })),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).toBe(true);
    expect(result.error).toBeNull();
    expect(result.status).toBe(200);
    expect(result.data).toEqual({ items: [{ id: "c-1" }], total: 1 });
  });

  it("passes the optional message through", async () => {
    globalThis.fetch.mockResolvedValue(
      respond(successBody({ id: "c-1" }, "Class created")),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).toBe(true);
    expect(result.message).toBe("Class created");
  });

  it("reports a null message when the backend sent none", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({ id: "c-1" })));

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.message).toBeNull();
  });
});

describe("error envelope", () => {
  it.each([
    [400, "Validation failed", "VALIDATION_FAILED"],
    [401, "Unauthorized", null],
    [403, "Permission denied", null],
    [404, "Class not found", null],
    [409, "Class is archived", "CLASS_ARCHIVED"],
  ])("maps a %i response to a typed failure", async (status, message, code) => {
    globalThis.fetch.mockResolvedValue(
      respond(errorBody(message, code ?? undefined), { status }),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).toBe(false);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(ApiError);
    expect(result.error.status).toBe(status);
    expect(result.error.message).toBe(message);
    expect(result.error.code).toBe(code);
  });

  it("calls it out when the backend sent no error code", async () => {
    globalThis.fetch.mockResolvedValue(
      respond(errorBody("Forbidden"), { status: 403 }),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.error.code).toBeNull();
  });

  it("never reports a failure as a success", async () => {
    globalThis.fetch.mockResolvedValue(
      respond(errorBody("Forbidden"), { status: 403 }),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).not.toBe(true);
    // An error must not be dressed up as an empty-but-successful collection.
    expect(result.data).not.toEqual([]);
    expect(result.data).not.toEqual({});
  });

  it("rejects a non-JSON error body rather than guessing", async () => {
    globalThis.fetch.mockResolvedValue(
      respond(null, { status: 500, notJson: true }),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).toBe(false);
    expect(result.error).toBeInstanceOf(ApiError);
    expect(result.error.status).toBe(500);
  });

  it("refuses a success envelope carried by a failing status code", async () => {
    globalThis.fetch.mockResolvedValue(
      respond(successBody({ items: [] }), { status: 500 }),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).toBe(false);
    expect(result.data).toBeNull();
  });

  it("refuses an error envelope carried by a 200 status code", async () => {
    globalThis.fetch.mockResolvedValue(
      respond(errorBody("Something went wrong"), { status: 200 }),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).toBe(false);
    expect(result.error.message).toBe("Something went wrong");
  });

  it.each([
    ["an empty object", {}],
    ["an undocumented shape", { result: "ok" }],
    ["a bare array", []],
    ["null", null],
  ])("refuses %s as an undocumented envelope", async (_label, body) => {
    globalThis.fetch.mockResolvedValue(respond(body));

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).toBe(false);
    expect(result.error).toBeInstanceOf(ApiError);
    expect(result.error.message).toContain("Unexpected API response");
  });
});

describe("network failure", () => {
  it("returns a typed failure instead of throwing", async () => {
    globalThis.fetch.mockRejectedValue(new TypeError("fetch failed"));

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.ok).toBe(false);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(ApiError);
    expect(result.error.status).toBeNull();
  });

  it("keeps the underlying cause for diagnostics", async () => {
    const cause = new TypeError("fetch failed");
    globalThis.fetch.mockRejectedValue(cause);

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.error.cause).toBe(cause);
  });
});

describe("Decimal and Date values", () => {
  it("preserves Decimal strings byte-for-byte", async () => {
    const data = {
      score: "12.50",
      percentage: "0.07",
      total: "99999999999999.99",
    };
    globalThis.fetch.mockResolvedValue(respond(successBody(data)));

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.data.score).toBe("12.50");
    expect(result.data.percentage).toBe("0.07");
    expect(result.data.total).toBe("99999999999999.99");
    expect(typeof result.data.percentage).toBe("string");
  });

  it("never converts a Decimal to a number", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({ score: "8.10" })));

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.data.score).not.toBe(8.1);
    expect(Number.isNaN(Number(result.data.score))).toBe(false);
    expect(typeof result.data.score).toBe("string");
  });

  it("preserves server instants as ISO-8601 strings", async () => {
    const serverTime = "2026-11-10T09:00:00.000Z";
    globalThis.fetch.mockResolvedValue(
      respond(successBody({ serverTime, createdAt: serverTime })),
    );

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.data.serverTime).toBe(serverTime);
    expect(result.data.createdAt).toBe(serverTime);
  });

  it("keeps a null Decimal null", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({ score: null })));

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(result.data.score).toBeNull();
  });
});

describe("secret and server-only boundary", () => {
  it("declares the server-only import", () => {
    expect(source()).toMatch(/^import "server-only";/m);
  });

  it("never echoes the access token in its result", async () => {
    globalThis.fetch.mockResolvedValue(respond(successBody({ items: [] })));

    const result = await apiRequest("/classes", { accessToken: TOKEN });

    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it("reads no environment secret directly", () => {
    expect(codeOnly(source())).not.toMatch(/process\.env/);
  });

  it("owns no second session or refresh mechanism", () => {
    const code = codeOnly(source());
    expect(code).not.toMatch(/auth\/refresh/);
    expect(code).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
  });

  it("issues requests through fetch only", () => {
    expect(codeOnly(source())).toMatch(/await fetch\(/);
  });
});
