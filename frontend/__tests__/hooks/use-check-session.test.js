import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The one client-side decision that logs a user out.
 *
 * A non-ok response is not a verdict on the session, so the hook must not act on
 * it: no redirect, no `router.refresh()` (which re-renders server components that
 * would fail the same way and replace the page the user is working on with an
 * error page). Only a 200 carrying `isLoggedIn: false` is a real answer.
 */
const router = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  // A protected route, so the redirect path is the one under test.
  usePathname: () => "/account",
}));

import { useCheckSession } from "@/hooks/use-check-session";

let fetchMock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  router.push.mockClear();
  router.refresh.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const answered = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

/** Runs one check and returns the cleanup, so the interval never outlives it. */
async function runOnce(response) {
  fetchMock.mockResolvedValue(response);
  const view = renderHook(() => useCheckSession());
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  return view;
}

describe("the API could not confirm the session", () => {
  it("does not redirect on 503", async () => {
    const { unmount } = await runOnce(
      answered(503, { isLoggedIn: null, reason: "backend_unavailable" }),
    );

    expect(router.push).not.toHaveBeenCalled();
    unmount();
  });

  it("does not refresh server components on 503", async () => {
    // A refresh would re-render server components that fail the same way, so
    // the user would lose the page they are on to an error boundary.
    const { unmount } = await runOnce(
      answered(503, { isLoggedIn: null, reason: "backend_unavailable" }),
    );

    expect(router.refresh).not.toHaveBeenCalled();
    unmount();
  });

  it("does not redirect on 500", async () => {
    const { unmount } = await runOnce(
      answered(500, { isLoggedIn: null, reason: "internal_error" }),
    );

    expect(router.push).not.toHaveBeenCalled();
    unmount();
  });

  it("ignores an isLoggedIn: false that arrives with a failure status", async () => {
    // Defence in depth: the route no longer sends this, but a stale cached
    // response or a future regression must not be able to log a user out.
    const { unmount } = await runOnce(answered(503, { isLoggedIn: false }));

    expect(router.push).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    unmount();
  });
});

describe("a real answer from a reachable API", () => {
  it("redirects on 200 with isLoggedIn false", async () => {
    const { unmount } = await runOnce(answered(200, { isLoggedIn: false }));

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith("/auth/login"),
    );
    unmount();
  });

  it("does not redirect on 200 with isLoggedIn true", async () => {
    const { unmount } = await runOnce(answered(200, { isLoggedIn: true }));

    // Give the effect a chance to finish before asserting the negative.
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(router.push).not.toHaveBeenCalled();
    unmount();
  });
});

describe("the heartbeat does not log on every check", () => {
  it("stays silent on a successful check", async () => {
    // The hook used to end every run with an unconditional `console.log`. It fired
    // on each 60 s heartbeat, on every tab focus and on every navigation, for every
    // visitor - and each call became a `console` breadcrumb attached to whatever
    // error was reported later. Removing it is the fix; this keeps it removed.
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const { unmount } = await runOnce(answered(200, { isLoggedIn: true }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());

    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();

    log.mockRestore();
    error.mockRestore();
    unmount();
  });

  it("still reports an invalid session on a protected route", async () => {
    // The useful half is kept: a redirect decision is worth a line.
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const { unmount } = await runOnce(answered(200, { isLoggedIn: false }));
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith("/auth/login"),
    );

    expect(log).toHaveBeenCalled();

    log.mockRestore();
    unmount();
  });
});
