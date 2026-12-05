import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The session gate must not swallow Sentry's tunnel path.
 *
 * The SDK posts every frontend event to `tunnelRoute` - `/monitoring` - and the
 * tunnel itself is an `afterFiles` rewrite, which Next.js evaluates *after*
 * middleware. So while `/monitoring` matched this matcher, the gate answered each
 * envelope with `307 Location: /auth/login` (measured), the browser re-posted it
 * to the login page (a 307 preserves the method), and no browser event could ever
 * reach Sentry - with the DSN, the CSP and the SDK all correct.
 *
 * The assertions below run the real matcher rather than checking that a string
 * appears in it, because "the exclusion was typed" and "the exclusion works" are
 * different claims, and only the second one prevents the regression.
 */
const PROXY = path.resolve(import.meta.dirname, "../../proxy.js");
const source = () => fs.readFileSync(PROXY, "utf8");

/** The matcher pattern as configured, compiled the way Next.js compiles it. */
function matcherRegex() {
  const line = source()
    .split("\n")
    .find((candidate) => candidate.includes("(?!api|"));
  expect(line, "the matcher literal must be present").toBeDefined();

  // The config stores it as one double-quoted string literal. `JSON.parse` is the
  // correct decoder for that literal - it turns the doubled `\\.` back into `\.
  // the way the runtime does - so the test compiles exactly what Next.js sees
  // rather than a hand-unescaped approximation of it.
  const pattern = JSON.parse(line.trim().replace(/,$/, ""));

  // Next.js does not use the string verbatim: `getMiddlewareMatchers` feeds it to
  // `path-to-regexp` and takes `regexStr`, which is anchored at both ends. Testing
  // the bare pattern would let a match start at any later `/`, so `/api/x` would
  // look gated. Anchoring mirrors the real semantics.
  return new RegExp(`^${pattern}$`);
}

/** True when the middleware runs for this pathname. Only the path is matched. */
const gated = (target) =>
  matcherRegex().test(new URL(target, "http://x").pathname);

describe("the Sentry tunnel bypasses the session gate", () => {
  it.each([
    "/monitoring",
    "/monitoring/",
    "/monitoring?o=1&p=1&r=de",
  ])("%s is not gated", (pathname) => {
    expect(gated(pathname)).toBe(false);
  });

  it("does not open up paths that merely start with monitoring", () => {
    // A prefix match would have excluded these too. The pattern anchors on `/`
    // or the end of the path for exactly this reason.
    for (const pathname of ["/monitoringsomething", "/monitoring-evil"]) {
      expect(gated(pathname)).toBe(true);
    }
  });
});

describe("authenticated routes keep their gate", () => {
  it.each([
    "/account",
    "/account/preferences",
    "/admin",
    "/admin/users",
    "/superadmin",
    "/superadmin/users",
    "/teacher",
    "/auth/mfa-recovery-setup",
  ])("%s is still gated", (pathname) => {
    expect(gated(pathname)).toBe(true);
  });

  it("keeps every exclusion the matcher already had", () => {
    for (const pathname of [
      "/api/auth/session-check",
      "/_next/static/chunks/x.js",
      "/static/logo.svg",
      "/.well-known/ard.json",
      "/favicon.ico",
      "/fonts/newsreader-latin.woff2",
    ]) {
      expect(gated(pathname), pathname).toBe(false);
    }
  });
});
