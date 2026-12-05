import { describe, expect, it } from "vitest";
import {
  formatRedactedDetails,
  isSensitiveKey,
  REDACTED,
  redactSensitive,
  TRUNCATED,
} from "@/lib/security/audit-redaction";

/**
 * Turn 303 — audit-log metadata redaction.
 *
 * `mapToAuditLogDTO` forwards the backend's `details` payload verbatim, so the
 * audit screen cannot assume it holds only safe fields. These tests pin the
 * display-layer guard that keeps a future credential out of the UI.
 */

describe("isSensitiveKey", () => {
  it("flags credential-shaped keys", () => {
    for (const key of [
      "password",
      "passwd",
      "passwordHash",
      "token",
      "accessToken",
      "refreshToken",
      "secret",
      "mfaSecret",
      "clientSecret",
      "apiKey",
      "api_key",
      "hash",
      "authorization",
      "cookie",
      "sessionId",
      "otp",
      "pepper",
      "csrfToken",
      "privateKey",
      "recoveryCode",
      "credentials",
    ]) {
      expect(isSensitiveKey(key), `${key} should be sensitive`).toBe(true);
    }
  });

  it("does not flag ordinary audit fields", () => {
    for (const key of [
      "action",
      "ipAddress",
      "userAgent",
      "reason",
      "roleName",
      "targetId",
      "success",
      "count",
      "email",
    ]) {
      expect(isSensitiveKey(key), `${key} should not be sensitive`).toBe(false);
    }
  });

  it("matches case-insensitively", () => {
    expect(isSensitiveKey("PASSWORD")).toBe(true);
    expect(isSensitiveKey("ApiKey")).toBe(true);
  });
});

describe("redactSensitive", () => {
  it("blanks a sensitive value without dropping the key", () => {
    const result = redactSensitive({ password: "hunter2", action: "LOGIN" });
    expect(result.password).toBe(REDACTED);
    expect(result.action).toBe("LOGIN");
  });

  it("redacts nested objects", () => {
    const result = redactSensitive({
      user: { email: "a@b.c", token: "abc" },
    });
    expect(result.user.token).toBe(REDACTED);
    expect(result.user.email).toBe("a@b.c");
  });

  it("redacts inside arrays, including arrays of objects", () => {
    const result = redactSensitive([{ secret: "x" }, { safe: "y" }]);
    expect(result[0].secret).toBe(REDACTED);
    expect(result[1].safe).toBe("y");
  });

  it("leaves primitives and null untouched", () => {
    expect(redactSensitive("plain")).toBe("plain");
    expect(redactSensitive(7)).toBe(7);
    expect(redactSensitive(null)).toBe(null);
    expect(redactSensitive(true)).toBe(true);
  });

  it("does not mutate the input", () => {
    const input = { password: "hunter2" };
    redactSensitive(input);
    expect(input.password).toBe("hunter2");
  });

  it("stops descending past the depth limit", () => {
    let deep = { value: "bottom" };
    for (let i = 0; i < 12; i += 1) deep = { nested: deep };
    expect(JSON.stringify(redactSensitive(deep))).toContain(TRUNCATED);
  });
});

describe("formatRedactedDetails", () => {
  it("returns null when there is nothing to show", () => {
    expect(formatRedactedDetails(null)).toBeNull();
    expect(formatRedactedDetails(undefined)).toBeNull();
  });

  it("pretty-prints ordinary detail", () => {
    const text = formatRedactedDetails({ action: "LOGIN", count: 2 });
    expect(text).toContain('"action": "LOGIN"');
    expect(text).toContain('"count": 2');
  });

  it("never emits a credential value", () => {
    const text = formatRedactedDetails({
      password: "hunter2",
      nested: { refreshToken: "r-123" },
    });
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("r-123");
    expect(text).toContain(REDACTED);
  });

  it("preserves empty objects rather than dropping them", () => {
    expect(formatRedactedDetails({})).toBe("{}");
  });
});
