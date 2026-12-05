import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The root Suspense boundary is deliberately absent — do not re-add it.
 *
 * `app/loading.jsx` used to render `<LoadingState />`, the "Loading..." text.
 * Sitting at the root of the App Router, it wrapped every route; on a cold load
 * of `/` that fallback became the first contentful paint while the real page
 * waited in a hidden streaming container for React to swap it in.
 *
 * Measured on a production build under 4x CPU throttling + Slow 4G, cache
 * disabled, Performance API only (no profiler):
 *
 *   with the root boundary   LCP median 1,940 ms   (2 LCP candidates: fallback, h1)
 *   without it               LCP median 1,044 ms   (1 candidate: the h1)
 *
 * TTFB did not move (565 -> 566 ms), so the ~896 ms was the client-side swap, not
 * server work. `/privacy` measured 1,772 ms without a boundary but has no
 * before/after: it was never measured with one.
 *
 * Console routes are unaffected, because each keeps its own boundary
 * (`app/{superadmin,admin,teacher,account}/loading.jsx`): in-console navigation
 * still shows a fallback, measured appearing 233 ms after the click. The price of
 * this removal is that public pages show no fallback during a client-side
 * navigation — measured as the previous page staying on screen for ~760 ms under
 * the throttled profile.
 *
 * A root `loading.jsx` therefore re-introduces the regression asserted against
 * here. If that is ever intended, change this test and record the new numbers.
 */
describe("the root loading boundary stays removed", () => {
  const appDir = path.join(import.meta.dirname, "..", "..", "app");

  it("has no root loading module", () => {
    expect(fs.existsSync(path.join(appDir, "loading.jsx"))).toBe(false);
    expect(fs.existsSync(path.join(appDir, "loading.js"))).toBe(false);
  });

  it("keeps a boundary on every segment that needs feedback", () => {
    for (const segment of [
      "superadmin",
      "admin",
      "teacher",
      "account",
      "auth",
    ]) {
      expect(
        fs.existsSync(path.join(appDir, segment, "loading.jsx")),
        `${segment} must keep its own loading boundary`,
      ).toBe(true);
    }
  });
});
