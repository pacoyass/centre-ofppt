import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Stage 5 — frontend compatibility with the backend error contract
 * (`docs/architecture/api_contracts.md` § 1.4–§ 1.6).
 *
 * These tests drive `apiRequest` with realistic response objects: a real HTTP
 * status, a `Headers`-shaped bag, and the body the server would actually send.
 * Nothing here asserts the source text of the client, so the suite keeps
 * holding if the implementation is rewritten.
 *
 * The contract they pin:
 * - a documented envelope keeps the server's code and message, and the real
 *   status is always authoritative;
 * - `errors[]` arrives as `{ field, message }` pairs or as `[]`, never as
 *   whatever the server happened to send;
 * - a non-JSON or non-envelope response is described from its status, so HTML
 *   from a proxy or a framework error page is never shown to a user;
 * - a request that never got a response is never reported as an HTTP error;
 * - nothing retries on its own.
 */

vi.mock("server-only", () => ({}));

import { ApiError, apiRequest } from "@/data-access/api-client";

/** Case-insensitive, `Headers`-shaped stand-in. */
function headersOf(entries = {}) {
  const values = new Map(
    Object.entries(entries).map(([name, value]) => [
      name.toLowerCase(),
      String(value),
    ]),
  );
  return { get: (name) => values.get(String(name).toLowerCase()) ?? null };
}

/** A response whose body parses as JSON. */
function jsonResponse(payload, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: headersOf(headers),
    json: async () => payload,
  };
}

/**
 * A response whose body is not JSON — an HTML error page, a proxy page, or an
 * empty body. The thrown message deliberately contains the first characters of
 * the body, which is where a careless client would leak it from.
 */
function nonJsonResponse({
  status = 500,
  headers = {},
  body = "<!DOCTYPE html><html><body><h1>Server Error</h1></body></html>",
} = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: headersOf(headers),
    text: body,
    json: async () => {
      throw new SyntaxError(
        `Unexpected token '<', "${body.slice(0, 16)}..." is not valid JSON`,
      );
    },
  };
}

const HTML_BODY =
  "<!DOCTYPE html><html><body><h1>Server Error</h1></body></html>";
const HTML_MARKERS = ["DOCTYPE", "<html>", "<h1>", "Server Error"];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the documented error envelope", () => {
  it("exposes the standard validation envelope with every field error", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        {
          status: "error",
          code: "VALIDATION_FAILED",
          message: "Validation failed",
          errors: [
            { field: "query.limit", message: "Must be a positive integer" },
            { field: "body.name", message: "Required" },
          ],
          requestId: "9f1c6d1e-0000-4000-8000-000000000001",
        },
        { status: 400 },
      ),
    );

    const result = await apiRequest("/classes");

    expect(result.ok).toBe(false);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(ApiError);
    expect(result.error.status).toBe(400);
    expect(result.error.code).toBe("VALIDATION_FAILED");
    expect(result.error.message).toBe("Validation failed");
    expect(result.error.errors).toEqual([
      { field: "query.limit", message: "Must be a positive integer" },
      { field: "body.name", message: "Required" },
    ]);
    expect(result.error.requestId).toBe("9f1c6d1e-0000-4000-8000-000000000001");
  });

  it("keeps the application code alongside the real HTTP status", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        {
          status: "error",
          code: "CLASS_CODE_TAKEN",
          message: "A class with this code already exists",
          requestId: "req-1",
        },
        { status: 409 },
      ),
    );

    const result = await apiRequest("/classes", { method: "POST" });

    expect(result.error.status).toBe(409);
    expect(result.error.code).toBe("CLASS_CODE_TAKEN");
    // The status and the code describe different things and both survive.
    expect(result.error.code).not.toBe("CONFLICT");
  });

  it("accepts an envelope that carries no optional property", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse({ status: "error", message: "Nope" }, { status: 400 }),
    );

    const result = await apiRequest("/classes");

    expect(result.error).toMatchObject({
      status: 400,
      code: null,
      message: "Nope",
      errors: [],
      requestId: null,
      retryAfter: null,
    });
  });

  it("keeps code null when the backend sent an empty or non-string code", async () => {
    globalThis.fetch
      .mockResolvedValueOnce(
        jsonResponse({ status: "error", code: "", message: "Empty" }, {}),
      )
      .mockResolvedValueOnce(
        jsonResponse({ status: "error", code: 42, message: "Number" }, {}),
      );

    expect((await apiRequest("/a")).error.code).toBeNull();
    expect((await apiRequest("/b")).error.code).toBeNull();
  });

  it("uses the status fallback message when the envelope has none", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse({ status: "error", message: "   " }, { status: 500 }),
    );

    const result = await apiRequest("/classes");

    expect(result.error.message).toBe("Something went wrong on our side.");
    expect(result.error.code).toBeNull();
  });

  it("drops malformed entries from errors[] instead of forwarding them", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        {
          status: "error",
          code: "VALIDATION_FAILED",
          message: "Validation failed",
          errors: [
            { field: "query.limit", message: "Must be a positive integer" },
            null,
            "not an object",
            {},
            { field: "only-a-field" },
            { message: "only-a-message" },
            { field: "   ", message: "blank field" },
            { field: 42, message: "numeric field" },
            { field: "body.ok", message: "Kept" },
            ["array", "entry"],
          ],
        },
        { status: 400 },
      ),
    );

    const result = await apiRequest("/classes");

    expect(result.error.errors).toEqual([
      { field: "query.limit", message: "Must be a positive integer" },
      { field: "body.ok", message: "Kept" },
    ]);
  });

  it("caps the number of field errors it keeps", async () => {
    const errors = Array.from({ length: 60 }, (_unused, index) => ({
      field: `f${index + 1}`,
      message: `problem ${index + 1}`,
    }));
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        { status: "error", code: "VALIDATION_FAILED", message: "No", errors },
        { status: 400 },
      ),
    );

    const result = await apiRequest("/classes");

    expect(result.error.errors).toHaveLength(50);
    expect(result.error.errors[0].field).toBe("f1");
    expect(result.error.errors[49].field).toBe("f50");
  });

  it("ignores an errors value that is not an array", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        {
          status: "error",
          code: "VALIDATION_FAILED",
          message: "No",
          errors: { field: "query.limit", message: "Wrong shape" },
        },
        { status: 400 },
      ),
    );

    expect((await apiRequest("/classes")).error.errors).toEqual([]);
  });
});

describe("status and code handling", () => {
  const statuses = [
    [400, "BAD_REQUEST"],
    [401, "UNAUTHORIZED"],
    [403, "FORBIDDEN"],
    [404, "NOT_FOUND"],
    [409, "CONFLICT"],
    [413, "PAYLOAD_TOO_LARGE"],
    [415, "UNSUPPORTED_MEDIA_TYPE"],
    [429, "RATE_LIMITED"],
    [500, "INTERNAL_ERROR"],
    [503, "SERVICE_UNAVAILABLE"],
  ];

  it.each(
    statuses,
  )("describes a %i response with the backend's documented %s code", async (status, code) => {
    globalThis.fetch.mockResolvedValue(nonJsonResponse({ status }));

    const result = await apiRequest("/classes");

    expect(result.ok).toBe(false);
    expect(result.status).toBe(status);
    expect(result.error.status).toBe(status);
    expect(result.error.code).toBe(code);
    expect(typeof result.error.message).toBe("string");
    expect(result.error.message.length).toBeGreaterThan(0);
  });

  it("uses the documented generic code for a status with no specific one", async () => {
    globalThis.fetch.mockResolvedValue(nonJsonResponse({ status: 418 }));

    const result = await apiRequest("/classes");

    expect(result.error.status).toBe(418);
    expect(result.error.code).toBe("HTTP_ERROR");
  });

  it("prefers a real application code over the status default", async () => {
    // The backend answers a CSRF rejection with 403 + `EBADCSRFTOKEN`.
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        {
          status: "error",
          code: "EBADCSRFTOKEN",
          message: "invalid csrf token",
          requestId: "req-csrf",
        },
        { status: 403 },
      ),
    );

    const result = await apiRequest("/classes", { method: "POST" });

    expect(result.error.status).toBe(403);
    expect(result.error.code).toBe("EBADCSRFTOKEN");
    expect(result.error.code).not.toBe("FORBIDDEN");
    expect(result.error.requestId).toBe("req-csrf");
  });

  it("never reports a failure as a success", async () => {
    globalThis.fetch.mockResolvedValue(jsonResponse({}, { status: 500 }));

    const result = await apiRequest("/classes");

    expect(result.ok).toBe(false);
    expect(result.data).toBeNull();
    expect(result.error).toBeInstanceOf(ApiError);
  });
});

describe("non-JSON, malformed and unknown bodies", () => {
  it("does not leak HTML from an error page", async () => {
    globalThis.fetch.mockResolvedValue(
      nonJsonResponse({ status: 404, body: HTML_BODY }),
    );

    const result = await apiRequest("/classes");

    expect(result.error.status).toBe(404);
    expect(result.error.code).toBe("NOT_FOUND");
    expect(result.error.message).toBe("The requested resource was not found.");

    const serialized = JSON.stringify(result);
    for (const marker of HTML_MARKERS) {
      expect(result.error.message).not.toContain(marker);
      expect(serialized).not.toContain(marker);
    }
  });

  it("never surfaces the body of an unrecognised envelope", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        { status: "unexpected", message: "<h1>Server Error</h1>" },
        { status: 200 },
      ),
    );

    const result = await apiRequest("/classes");

    expect(result.error.message).toContain("Unexpected API response");
    expect(JSON.stringify(result)).not.toContain("<h1>");
    expect(result.error.code).toBe("HTTP_ERROR");
  });

  it("treats invalid JSON like any other non-JSON body", async () => {
    globalThis.fetch.mockResolvedValue(nonJsonResponse({ status: 500 }));

    const result = await apiRequest("/classes");

    expect(result.error.code).toBe("INTERNAL_ERROR");
    expect(result.error.message).toBe("Something went wrong on our side.");
    expect(JSON.stringify(result)).not.toContain("not valid JSON");
  });

  it("treats an empty body like any other non-JSON body", async () => {
    globalThis.fetch.mockResolvedValue({
      ok: true,
      status: 204,
      headers: headersOf(),
      json: async () => {
        throw new SyntaxError("Unexpected end of JSON input");
      },
    });

    const result = await apiRequest("/classes");

    expect(result.error.status).toBe(204);
    expect(result.error.code).toBe("HTTP_ERROR");
    expect(result.error.message).toBe("The request could not be completed.");
  });

  it("tolerates a response object with no headers at all", async () => {
    globalThis.fetch.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });

    const result = await apiRequest("/classes");

    expect(result.error.requestId).toBeNull();
    expect(result.error.retryAfter).toBeNull();
    expect(result.error.code).toBe("INTERNAL_ERROR");
  });

  it("tolerates a headers bag that throws", async () => {
    globalThis.fetch.mockResolvedValue({
      ok: false,
      status: 500,
      headers: {
        get: () => {
          throw new Error("broken headers");
        },
      },
      json: async () => ({}),
    });

    const result = await apiRequest("/classes");

    expect(result.error.status).toBe(500);
    expect(result.error.code).toBe("INTERNAL_ERROR");
  });
});

describe("request correlation", () => {
  it("reads the request id from the body", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        { status: "error", message: "Nope", requestId: "body-id" },
        { status: 400, headers: { "X-Request-ID": "header-id" } },
      ),
    );

    expect((await apiRequest("/classes")).error.requestId).toBe("body-id");
  });

  it("falls back to the X-Request-ID header", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        { status: "error", message: "Nope" },
        { status: 400, headers: { "X-Request-ID": "header-id" } },
      ),
    );

    expect((await apiRequest("/classes")).error.requestId).toBe("header-id");
  });

  it("carries the header id on a response that is not an envelope", async () => {
    globalThis.fetch.mockResolvedValue(
      nonJsonResponse({ status: 502, headers: { "x-request-id": "proxy-id" } }),
    );

    expect((await apiRequest("/classes")).error.requestId).toBe("proxy-id");
  });

  it("ignores a request id that is not a non-empty string", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        { status: "error", message: "Nope", requestId: 123 },
        { status: 400, headers: { "X-Request-ID": "header-id" } },
      ),
    );

    expect((await apiRequest("/classes")).error.requestId).toBe("header-id");
  });

  it("is null when neither source carries an id", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse({ status: "error", message: "Nope" }, { status: 400 }),
    );

    expect((await apiRequest("/classes")).error.requestId).toBeNull();
  });
});

describe("Retry-After", () => {
  it("reads delta-seconds from a rate-limited response", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        {
          status: "error",
          code: "RATE_LIMITED",
          message: "Too many requests. Please try again later.",
          requestId: "req-429",
        },
        { status: 429, headers: { "Retry-After": "120" } },
      ),
    );

    const result = await apiRequest("/classes");

    expect(result.error.status).toBe(429);
    expect(result.error.code).toBe("RATE_LIMITED");
    expect(result.error.retryAfter).toBe(120);
  });

  it("reads an HTTP-date form", async () => {
    const at = new Date(Date.now() + 60_000).toUTCString();
    globalThis.fetch.mockResolvedValue(
      nonJsonResponse({ status: 429, headers: { "Retry-After": at } }),
    );

    const { retryAfter } = (await apiRequest("/classes")).error;

    expect(retryAfter).toBeGreaterThanOrEqual(55);
    expect(retryAfter).toBeLessThanOrEqual(61);
  });

  it("is null when the header is absent", async () => {
    globalThis.fetch.mockResolvedValue(nonJsonResponse({ status: 429 }));

    expect((await apiRequest("/classes")).error.retryAfter).toBeNull();
  });

  it("is null when the header cannot be interpreted", async () => {
    globalThis.fetch.mockResolvedValue(
      nonJsonResponse({ status: 429, headers: { "Retry-After": "soon" } }),
    );

    expect((await apiRequest("/classes")).error.retryAfter).toBeNull();
  });

  it("is exposed without the client retrying anything", async () => {
    globalThis.fetch.mockResolvedValue(
      nonJsonResponse({ status: 429, headers: { "Retry-After": "30" } }),
    );

    await apiRequest("/classes", { method: "POST", body: { name: "x" } });

    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("is read from any status, not only 429", async () => {
    globalThis.fetch.mockResolvedValue(
      nonJsonResponse({
        status: 503,
        headers: { "Retry-After": "15" },
      }),
    );

    const result = await apiRequest("/classes");

    expect(result.error.code).toBe("SERVICE_UNAVAILABLE");
    expect(result.error.retryAfter).toBe(15);
  });
});

describe("transport failures", () => {
  it("reports a network failure with no HTTP status", async () => {
    const cause = new TypeError("fetch failed");
    globalThis.fetch.mockRejectedValue(cause);

    const result = await apiRequest("/classes");

    expect(result.ok).toBe(false);
    expect(result.data).toBeNull();
    expect(result.status).toBeNull();
    expect(result.error.status).toBeNull();
    expect(result.error.code).toBeNull();
    expect(result.error.errors).toEqual([]);
    expect(result.error.message).toBe("The backend API could not be reached.");
    expect(result.error.cause).toBe(cause);
  });

  it("preserves cancellation semantics instead of classifying an abort as HTTP", async () => {
    const abort = new Error("The operation was aborted.");
    abort.name = "AbortError";
    globalThis.fetch.mockRejectedValue(abort);

    const controller = new AbortController();
    const result = await apiRequest("/classes", { signal: controller.signal });

    expect(result.ok).toBe(false);
    expect(result.status).toBeNull();
    expect(result.error.status).toBeNull();
    expect(result.error.cause).toBe(abort);
    // The caller can still tell cancellation apart, through the cause.
    expect(result.error.cause.name).toBe("AbortError");
  });

  it("returns a failure rather than throwing when fetch rejects", async () => {
    globalThis.fetch.mockRejectedValue(new Error("boom"));

    await expect(apiRequest("/classes")).resolves.toMatchObject({ ok: false });
  });
});

describe("backward compatibility", () => {
  it("keeps the original constructor signature", () => {
    const plain = new ApiError("Something failed");
    expect(plain).toBeInstanceOf(Error);
    expect(plain.name).toBe("ApiError");
    expect(plain.message).toBe("Something failed");
    expect(plain.status).toBeNull();
    expect(plain.code).toBeNull();
    expect(plain.errors).toEqual([]);
    expect(plain.requestId).toBeNull();
    expect(plain.retryAfter).toBeNull();
    expect("cause" in plain).toBe(false);

    const cause = new Error("root");
    const full = new ApiError("Rejected", {
      status: 404,
      code: "NOT_FOUND",
      cause,
    });
    expect(full).toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(full.cause).toBe(cause);
  });

  it("always exposes errors as an array, whatever the caller passed", () => {
    expect(new ApiError("a", { errors: null }).errors).toEqual([]);
    expect(new ApiError("b", { errors: "nope" }).errors).toEqual([]);
    expect(new ApiError("c", { errors: undefined }).errors).toEqual([]);
    expect(
      new ApiError("d", { errors: [{ field: "a.b", message: "no" }] }).errors,
    ).toEqual([{ field: "a.b", message: "no" }]);
  });

  it("still satisfies consumers that read message, status and code only", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        {
          status: "error",
          code: "CLASS_ARCHIVED",
          message: "This class is archived",
        },
        { status: 409 },
      ),
    );

    const { ok, status, message, error } = await apiRequest("/classes");

    expect(ok).toBe(false);
    expect(status).toBe(409);
    expect(message).toBe("This class is archived");
    expect(error.message).toBe(message);
    expect(error.status).toBe(status);
    expect(error.code).toBe("CLASS_ARCHIVED");
  });
});

describe("successful responses are unchanged", () => {
  it("returns the documented success result", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse({
        status: "success",
        data: { items: [{ id: "c-1" }], total: 1 },
        message: "OK",
      }),
    );

    const result = await apiRequest("/classes");

    expect(result).toEqual({
      ok: true,
      status: 200,
      data: { items: [{ id: "c-1" }], total: 1 },
      message: "OK",
      error: null,
    });
  });

  it("returns null data when the envelope carries none", async () => {
    globalThis.fetch.mockResolvedValue(jsonResponse({ status: "success" }));

    const result = await apiRequest("/classes");

    expect(result.ok).toBe(true);
    expect(result.data).toBeNull();
    expect(result.message).toBeNull();
    expect(result.error).toBeNull();
  });

  it("does not attach an error to a success", async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(
        { status: "success", data: {} },
        { status: 200, headers: { "Retry-After": "10" } },
      ),
    );

    const result = await apiRequest("/classes");

    expect(result.error).toBeNull();
    expect("retryAfter" in result).toBe(false);
  });
});
