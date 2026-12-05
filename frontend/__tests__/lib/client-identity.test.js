import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const headersMock = vi.fn();
vi.mock("next/headers", () => ({ headers: () => headersMock() }));

const {
  CLIENT_IP_HEADER,
  CLIENT_SIG_HEADER,
  CLIENT_TS_HEADER,
  clientIdentityHeaders,
  clientIdentityHeadersFrom,
  resolveClientAddress,
  signClientAddress,
} = await import("../../lib/security/client-identity.js");

/**
 * Turn 319 D1/D2 — the sending half.
 *
 * The backend verifies HMAC-SHA-256 over `${issuedAt}.${ip}` and accepts a
 * 120-second window. These tests pin the wire format so the two halves cannot
 * drift apart silently, and pin the address-selection rules so a browser cannot
 * choose its own rate-limit bucket.
 */

const SECRET = "k".repeat(32);

/** A `Headers`-like view over a plain object, which is what `next/headers` gives. */
const headerList = (values) => ({
  get: (name) => values[name.toLowerCase()] ?? null,
});

describe("resolveClientAddress", () => {
  it("uses the proxy-set x-real-ip", () => {
    expect(
      resolveClientAddress(headerList({ "x-real-ip": "203.0.113.5" })),
    ).toBe("203.0.113.5");
  });

  it("prefers x-real-ip over a client-supplied forwarding chain", () => {
    // nginx overwrites x-real-ip with the peer address and appends to
    // x-forwarded-for, so a spoofed left-most entry must never win.
    expect(
      resolveClientAddress(
        headerList({
          "x-real-ip": "203.0.113.5",
          "x-forwarded-for": "1.2.3.4, 203.0.113.5",
        }),
      ),
    ).toBe("203.0.113.5");
  });

  it("falls back to the right-most forwarded entry", () => {
    // The right-most value is the one our own proxy appended; everything to its
    // left was supplied by the client.
    expect(
      resolveClientAddress(
        headerList({ "x-forwarded-for": "9.9.9.9, 1.2.3.4, 198.51.100.9" }),
      ),
    ).toBe("198.51.100.9");
  });

  it("skips unparseable entries rather than signing them", () => {
    expect(
      resolveClientAddress(
        headerList({ "x-forwarded-for": "not-an-ip, also-bad, 198.51.100.9" }),
      ),
    ).toBe("198.51.100.9");
  });

  it("returns null when the request carries no address", () => {
    expect(resolveClientAddress(headerList({}))).toBeNull();
    expect(resolveClientAddress(null)).toBeNull();
    expect(resolveClientAddress(undefined)).toBeNull();
  });

  it("returns null for a header that is not an IP", () => {
    expect(
      resolveClientAddress(headerList({ "x-real-ip": "evil" })),
    ).toBeNull();
    expect(
      resolveClientAddress(headerList({ "x-real-ip": "203.0.113.5/24" })),
    ).toBeNull();
  });

  it("does not throw on a headers object that fails", () => {
    const exploding = {
      get() {
        throw new Error("no request scope");
      },
    };
    expect(resolveClientAddress(exploding)).toBeNull();
  });

  it("accepts IPv6", () => {
    expect(
      resolveClientAddress(headerList({ "x-real-ip": "2001:db8::1" })),
    ).toBe("2001:db8::1");
  });
});

describe("signClientAddress", () => {
  it("matches the backend's wire format exactly", () => {
    // Pinned vector: HMAC-SHA-256("k" * 32) over "1700000000000.203.0.113.5".
    // `backend/src/core/utils/client-identity.js` verifies this same string.
    const signed = signClientAddress("203.0.113.5", {
      now: 1_700_000_000_000,
      secret: SECRET,
    });

    expect(signed).toEqual({
      ip: "203.0.113.5",
      issuedAt: "1700000000000",
      signature:
        "a67357fcda401bbeb2bc246a8f3ea14e071da3f314422ccb97604a650e4a3173",
    });
  });

  it("refuses to sign a non-address", () => {
    expect(signClientAddress("not-an-ip", { secret: SECRET })).toBeNull();
    expect(signClientAddress("", { secret: SECRET })).toBeNull();
    expect(signClientAddress(null, { secret: SECRET })).toBeNull();
  });

  it("refuses to sign without a usable secret", () => {
    expect(signClientAddress("203.0.113.5", { secret: undefined })).toBeNull();
    expect(signClientAddress("203.0.113.5", { secret: "short" })).toBeNull();
  });

  it("produces a different signature per address and per instant", () => {
    const now = 1_700_000_000_000;
    const a = signClientAddress("203.0.113.5", { now, secret: SECRET });
    const b = signClientAddress("198.51.100.9", { now, secret: SECRET });
    const c = signClientAddress("203.0.113.5", {
      now: now + 1,
      secret: SECRET,
    });

    expect(a.signature).not.toBe(b.signature);
    expect(a.signature).not.toBe(c.signature);
  });

  it("never puts the address in the signature in clear", () => {
    const signed = signClientAddress("203.0.113.5", { secret: SECRET });
    expect(signed.signature).not.toContain("203.0.113.5");
    expect(signed.signature).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("clientIdentityHeadersFrom", () => {
  it("returns the three headers the backend reads", () => {
    // Names are a contract with `backend/src/core/utils/client-identity.js`.
    expect(CLIENT_IP_HEADER).toBe("x-client-ip");
    expect(CLIENT_TS_HEADER).toBe("x-client-ip-issued-at");
    expect(CLIENT_SIG_HEADER).toBe("x-client-ip-signature");

    const out = clientIdentityHeadersFrom(
      headerList({ "x-real-ip": "203.0.113.5" }),
      { now: 1_700_000_000_000, secret: SECRET },
    );

    expect(Object.keys(out).sort()).toEqual(
      [CLIENT_IP_HEADER, CLIENT_SIG_HEADER, CLIENT_TS_HEADER].sort(),
    );
    expect(out[CLIENT_IP_HEADER]).toBe("203.0.113.5");
    expect(out[CLIENT_TS_HEADER]).toBe("1700000000000");
    expect(out[CLIENT_SIG_HEADER]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns nothing when there is no address to sign", () => {
    // No headers beats a half-formed header the API might trust.
    expect(
      clientIdentityHeadersFrom(headerList({}), { secret: SECRET }),
    ).toEqual({});
  });

  it("returns nothing when the secret is missing", () => {
    expect(
      clientIdentityHeadersFrom(headerList({ "x-real-ip": "203.0.113.5" }), {
        secret: undefined,
      }),
    ).toEqual({});
  });
});

describe("clientIdentityHeaders", () => {
  it("reads the current request's headers", async () => {
    headersMock.mockResolvedValueOnce(
      headerList({ "x-real-ip": "198.51.100.9" }),
    );

    const out = await clientIdentityHeaders({
      now: 1_700_000_000_000,
      secret: SECRET,
    });

    expect(out[CLIENT_IP_HEADER]).toBe("198.51.100.9");
  });

  it("yields nothing outside a request scope instead of throwing", async () => {
    // `headers()` throws during a build-time prerender or a background job.
    headersMock.mockRejectedValueOnce(new Error("outside a request scope"));

    await expect(clientIdentityHeaders({ secret: SECRET })).resolves.toEqual(
      {},
    );
  });
});
