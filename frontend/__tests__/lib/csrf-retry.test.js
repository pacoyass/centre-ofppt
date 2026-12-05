import { describe, expect, it } from "vitest";

/**
 * Stage D's retry policy, in isolation.
 *
 * The transport tests (`data-access/csrf-retry.test.js`) prove the retry happens;
 * this file proves the rule that decides it, including the paths where a retry
 * would be wrong.
 */
import {
  CSRF_EXEMPT_PATHS,
  CSRF_REJECTION_CODE,
  isRetryableCsrfRejection,
} from "@/lib/csrf-retry";

describe("isRetryableCsrfRejection", () => {
  it("accepts the backend's rejection code on an ordinary mutation", () => {
    expect(isRetryableCsrfRejection("/api/classes", CSRF_REJECTION_CODE)).toBe(
      true,
    );
    expect(
      isRetryableCsrfRejection(
        "http://127.0.0.1:5000/api/auth/login",
        CSRF_REJECTION_CODE,
      ),
    ).toBe(true);
  });

  it("rejects every other code, including an absent one", () => {
    for (const code of [
      undefined,
      null,
      "",
      "FORBIDDEN",
      "RATE_LIMITED",
      "VALIDATION_FAILED",
      "ebadcsrftoken",
    ]) {
      expect(isRetryableCsrfRejection("/api/classes", code), String(code)).toBe(
        false,
      );
    }
  });

  it("never retries the CSRF-exempt routes", () => {
    expect(CSRF_EXEMPT_PATHS).toEqual(["/auth/refresh", "/auth/logout"]);
    for (const path of CSRF_EXEMPT_PATHS) {
      expect(
        isRetryableCsrfRejection(`/api${path}`, CSRF_REJECTION_CODE),
        path,
      ).toBe(false);
      // With a query string, which is how the login page calls them.
      expect(
        isRetryableCsrfRejection(`/api${path}?x=1`, CSRF_REJECTION_CODE),
        path,
      ).toBe(false);
    }
  });

  it("keeps an unparseable path retryable rather than throwing", () => {
    expect(isRetryableCsrfRejection(undefined, CSRF_REJECTION_CODE)).toBe(true);
    expect(isRetryableCsrfRejection(null, CSRF_REJECTION_CODE)).toBe(true);
  });
});
