import { describe, expect, it } from "vitest";
import {
  assertProductionOrigin,
  DEVELOPMENT_APP_URL,
  isLocalHttpOrigin,
  resolvePublicOrigin,
} from "@/lib/public-url";

/**
 * The frontend must agree with the backend about the public origin, because the
 * backend builds the invitation and reset links from its own APP_URL. These
 * cases pin the same rules on this side, including the one that caused the
 * defect: a localhost value silently standing in for a production origin.
 */
describe("public origin — development", () => {
  it("falls back to the local origin when unset", () => {
    expect(resolvePublicOrigin(undefined, "development")).toBe(
      DEVELOPMENT_APP_URL,
    );
    expect(resolvePublicOrigin("  ", "development")).toBe(DEVELOPMENT_APP_URL);
  });

  it("accepts http for a local or LAN origin", () => {
    expect(resolvePublicOrigin("http://localhost:3000", "development")).toBe(
      "http://localhost:3000",
    );
    expect(resolvePublicOrigin("http://192.168.1.20:3000", "development")).toBe(
      "http://192.168.1.20:3000",
    );
  });

  it("strips a trailing slash", () => {
    expect(resolvePublicOrigin("http://localhost:3000/", "development")).toBe(
      "http://localhost:3000",
    );
  });
});

describe("public origin — rejected shapes, in every environment", () => {
  it.each([
    ["not a url", /must be absolute/],
    ["app.example.com", /must be absolute/],
    ["javascript:alert(1)", /must use http:\/\/ or https:\/\//],
    ["https://user:secret@app.example.com", /must not contain credentials/],
    ["https://app.example.com/login", /origin only/],
    ["https://app.example.com?x=1", /origin only/],
    ["https://app.example.com#top", /origin only/],
  ])("rejects %s", (value, message) => {
    expect(() => resolvePublicOrigin(value, "development")).toThrow(message);
  });
});

describe("production guard", () => {
  it("is a no-op outside production, so a local build is not blocked", () => {
    expect(assertProductionOrigin(undefined, "development")).toBe(
      DEVELOPMENT_APP_URL,
    );
    // `next build` runs with NODE_ENV=production and a developer's local
    // .env.local; validation must not run at that point. This call stands in for
    // the request-time guard, which is the only place it runs.
    expect(() =>
      resolvePublicOrigin("http://localhost:3000", "production"),
    ).not.toThrow();
  });

  it("refuses to serve production without a configured origin", () => {
    expect(() => assertProductionOrigin(undefined, "production")).toThrow(
      /NEXT_PUBLIC_APP_URL is required in production/,
    );
    expect(() => assertProductionOrigin("", "production")).toThrow(
      /required in production/,
    );
  });

  it.each([
    "http://app.example.com",
    "https://localhost",
    "https://localhost:3000",
    "https://app.localhost",
    "https://127.0.0.1",
    "https://0.0.0.0",
    "https://[::1]",
  ])("refuses the non-public production origin %s", (value) => {
    expect(() => assertProductionOrigin(value, "production")).toThrow();
  });

  it("accepts a public https origin and returns the canonical form", () => {
    expect(
      assertProductionOrigin("https://topos.example.ma/", "production"),
    ).toBe("https://topos.example.ma");
  });
});

describe("production guard — plain http on this machine, before deployment", () => {
  it("accepts a loopback http origin when local http is allowed", () => {
    for (const value of [
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://[::1]:3000",
    ]) {
      expect(
        assertProductionOrigin(value, "production", { allowLocalHttp: true }),
      ).toBe(value);
    }
  });

  it("still refuses a public http origin", () => {
    expect(() =>
      assertProductionOrigin("http://app.example.com", "production", {
        allowLocalHttp: true,
      }),
    ).toThrow(/https:\/\//);
    expect(() =>
      assertProductionOrigin("http://192.168.1.20:3000", "production", {
        allowLocalHttp: true,
      }),
    ).toThrow();
  });

  it("still refuses a loopback https origin (unreachable by design)", () => {
    expect(() =>
      assertProductionOrigin("https://localhost:3000", "production", {
        allowLocalHttp: true,
      }),
    ).toThrow();
  });

  it("keeps the public https rules", () => {
    expect(
      assertProductionOrigin("https://topos.example.ma/", "production", {
        allowLocalHttp: true,
      }),
    ).toBe("https://topos.example.ma");
  });

  it("stays strict when the caller does not opt in", () => {
    expect(() =>
      assertProductionOrigin("http://localhost:3000", "production"),
    ).toThrow(/https:\/\//);
  });

  it("identifies only loopback http origins as local", () => {
    expect(isLocalHttpOrigin("http://localhost:3000")).toBe(true);
    expect(isLocalHttpOrigin("http://127.0.0.1:3000")).toBe(true);
    expect(isLocalHttpOrigin("https://localhost:3000")).toBe(false);
    expect(isLocalHttpOrigin("http://app.example.com")).toBe(false);
    expect(isLocalHttpOrigin("http://192.168.1.20:3000")).toBe(false);
    expect(isLocalHttpOrigin(undefined)).toBe(false);
  });
});

describe("agreement with the backend", () => {
  it("produces the same invitation URL the backend e-mails", () => {
    const origin = assertProductionOrigin(
      "https://topos.example.ma",
      "production",
    );
    expect(`${origin}/auth/invite/accept?token=abc`).toBe(
      "https://topos.example.ma/auth/invite/accept?token=abc",
    );
  });
});
