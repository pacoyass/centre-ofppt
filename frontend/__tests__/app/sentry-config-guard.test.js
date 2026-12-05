import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The org / project / token triplet.
 *
 * `SENTRY_AUTH_TOKEN` is the only one whose name says "secret", so it is the one
 * an operator is most likely to set alone. Doing that points the source-map
 * upload at the placeholders in `next.config.mjs` - an organisation and a project
 * that do not exist - and in CI, where `silent` is false, the build stops with an
 * error naming a project nobody created. The config now refuses to build that way.
 */
const withSentryConfig = vi.hoisted(() =>
  vi.fn((config) => ({ config, sentry: true })),
);

// v11 moved the build-time configuration to `@sentry/nextjs/config` ("The
// `withSentryConfig` Entry Point Moved"), which is the specifier `next.config.mjs`
// now imports, so the mock has to name that entry point to intercept it.
vi.mock("@sentry/nextjs/config", () => ({ withSentryConfig }));

const SENTRY_VARS = ["SENTRY_ORG", "SENTRY_PROJECT", "SENTRY_AUTH_TOKEN"];

/** Imports the config fresh, under the current environment. */
async function loadConfig() {
  vi.resetModules();
  withSentryConfig.mockClear();
  return import("../../next.config.mjs");
}

const setEnv = (values) => {
  for (const name of SENTRY_VARS) delete process.env[name];
  Object.assign(process.env, values);
};

beforeEach(() => setEnv({}));

afterEach(() => setEnv({}));

describe("all three variables, or none", () => {
  it("builds when none are set", async () => {
    // The documented off state: no upload, and `withSentryConfig` still runs so
    // tunnelRoute and the webpack options stay configured.
    await expect(loadConfig()).resolves.toBeDefined();
    expect(withSentryConfig).toHaveBeenCalledTimes(1);
  });

  it("builds when all three are set", async () => {
    setEnv({
      SENTRY_ORG: "topos",
      SENTRY_PROJECT: "web",
      SENTRY_AUTH_TOKEN: "token",
    });

    await expect(loadConfig()).resolves.toBeDefined();

    const [, options] = withSentryConfig.mock.calls[0];
    expect(options.org).toBe("topos");
    expect(options.project).toBe("web");
    expect(options.authToken).toBe("token");
  });

  it("refuses a token with no org or project", async () => {
    setEnv({ SENTRY_AUTH_TOKEN: "token" });

    await expect(loadConfig()).rejects.toThrow(/SENTRY_ORG and SENTRY_PROJECT/);
  });

  it("names exactly what is missing", async () => {
    setEnv({ SENTRY_AUTH_TOKEN: "token", SENTRY_ORG: "topos" });

    await expect(loadConfig()).rejects.toThrow(/SENTRY_PROJECT is not/);
  });

  it("does not complain when org and project are set without a token", async () => {
    // No token means no upload, which is the documented behaviour for a build
    // that does not deploy. That is not a misconfiguration.
    setEnv({ SENTRY_ORG: "topos", SENTRY_PROJECT: "web" });

    await expect(loadConfig()).resolves.toBeDefined();
  });

  it("keeps the upload silent locally and loud in CI", async () => {
    // The asymmetry is why the failure above only appears in CI; it is worth
    // pinning so nobody "fixes" it by making the local build noisy.
    setEnv({
      SENTRY_ORG: "topos",
      SENTRY_PROJECT: "web",
      SENTRY_AUTH_TOKEN: "t",
    });
    const previous = process.env.CI;
    try {
      delete process.env.CI;
      await loadConfig();
      expect(withSentryConfig.mock.calls[0][1].silent).toBe(true);

      process.env.CI = "true";
      await loadConfig();
      expect(withSentryConfig.mock.calls[0][1].silent).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.CI;
      else process.env.CI = previous;
    }
  });
});
