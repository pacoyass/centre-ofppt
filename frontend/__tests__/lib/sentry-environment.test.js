import { describe, expect, it, vi } from "vitest";

/**
 * The environment tag must come from this application, not from the SDK's default.
 *
 * `@sentry/core` defines `DEFAULT_ENVIRONMENT = "production"` (`build/esm/constants.js`)
 * and applies it in `utils/prepareEvent.js` as
 * `event.environment = event.environment || environment || DEFAULT_ENVIRONMENT`.
 * With no `environment` option, every event raised on a developer's machine was
 * filed as a **production** event: environment-scoped alert rules, saved searches
 * and issue counts all read it wrong. A raw event from this project showed exactly
 * that - `"environment": "production"` on a `NODE_ENV=development` process.
 *
 * This is asserted by execution rather than by reading the source: the same
 * convention as `sentry-redaction.test.js`, which imports each config with the SDK
 * mocked and inspects the options handed to `init`.
 */
const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  replayIntegration: vi.fn(() => ({ name: "Replay" })),
  captureException: vi.fn(),
  captureRequestError: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => sentry);

/** Imports one config freshly and returns the options it passed to `init`. */
async function optionsFor(name) {
  vi.resetModules();
  sentry.init.mockClear();

  if (name === "client") await import("../../instrumentation-client.js");
  else if (name === "server") await import("../../sentry.server.config.js");
  else await import("../../sentry.edge.config.js");

  expect(
    sentry.init,
    `${name} must call init exactly once`,
  ).toHaveBeenCalledTimes(1);
  return sentry.init.mock.calls[0][0];
}

describe("every config states the environment explicitly", () => {
  it.each([
    "client",
    "server",
    "edge",
  ])("%s passes NODE_ENV as environment", async (name) => {
    const options = await optionsFor(name);

    expect(options.environment).toBe(process.env.NODE_ENV);
  });

  it.each([
    "client",
    "server",
    "edge",
  ])("%s never leaves it undefined", async (name) => {
    // `undefined` is not a harmless value here: the SDK treats a falsy
    // `environment` as "use the default", and the default is `production`.
    // This is the assertion that would have caught the original defect.
    const options = await optionsFor(name);

    expect(options.environment).toBeDefined();
    expect(options.environment).not.toBe("");
    expect(options.environment).not.toBe("production");
  });

  it("is not the SDK's default by accident", async () => {
    // Vitest runs with NODE_ENV=test. If a config omitted the option the value
    // here would be `undefined` and the comparison above would fail - which is
    // the point. Asserting the exact value keeps the test honest about what it
    // is comparing against.
    expect(process.env.NODE_ENV).toBe("test");

    const options = await optionsFor("server");
    expect(options.environment).toBe("test");
  });
});
