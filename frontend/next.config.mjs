// v11 moved the build-time configuration to its own entry point
// ("The `withSentryConfig` Entry Point Moved", v10-to-v11 migration guide).
import { withSentryConfig } from "@sentry/nextjs/config";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Defaults to `.next`, so nothing changes for `dev`, `build`, CI or the existing
  // scripts. The override lets an end-to-end run serve a second instance on another
  // port without sharing `.next` with a `next dev` that is already running: two Next
  // processes writing one artifact directory corrupt each other's cache and lock
  // files. Set `NEXT_DIST_DIR` to isolate, leave it unset otherwise.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  output: process.env.BUILD_STANDALONE === "true" ? "standalone" : undefined,
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },
  async headers() {
    return [
      {
        source: "/appeal",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  images: {
    remotePatterns: [
      {
        protocol: "http",
        hostname: "127.0.0.1",
        port: "5000",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
};

const SENTRY_ORG = process.env.SENTRY_ORG;
const SENTRY_PROJECT = process.env.SENTRY_PROJECT;
const SENTRY_AUTH_TOKEN = process.env.SENTRY_AUTH_TOKEN;

/**
 * The org, project and auth token are one unit, and setting only some of them
 * fails in a way that is hard to read.
 *
 * `authToken` alone (the one variable whose name suggests it is the only secret
 * needed) makes the build upload source maps to the placeholders below - an org
 * and a project that do not exist. Locally `silent` hides the failure; in CI,
 * where `silent` is false, the build stops with an error naming a project nobody
 * has ever created. Failing here instead says which variable is missing.
 *
 * Setting org and project without a token is not an error: the upload is simply
 * skipped, which is the documented behaviour for a build that does not deploy.
 */
const MISSING_SENTRY_UPLOAD_VARS = [
  ["SENTRY_ORG", SENTRY_ORG],
  ["SENTRY_PROJECT", SENTRY_PROJECT],
]
  .filter(([, value]) => !value)
  .map(([name]) => name);

if (SENTRY_AUTH_TOKEN && MISSING_SENTRY_UPLOAD_VARS.length > 0) {
  throw new Error(
    `SENTRY_AUTH_TOKEN is set but ${MISSING_SENTRY_UPLOAD_VARS.join(" and ")} ` +
      `${MISSING_SENTRY_UPLOAD_VARS.length === 1 ? "is" : "are"} not. Source-map ` +
      "upload needs all three, or it targets a placeholder organisation and " +
      "fails the build. Set them together, or unset SENTRY_AUTH_TOKEN to skip the " +
      "upload.",
  );
}

export default withSentryConfig(nextConfig, {
  org: SENTRY_ORG || "your-org-name",
  project: SENTRY_PROJECT || "your-project-name",
  authToken: SENTRY_AUTH_TOKEN,
  widenClientFileUpload: true,
  tunnelRoute: "/monitoring",
  // `hideSourceMaps: true` used to sit here. v10 does not recognise the option --
  // there is no reference to it anywhere in the installed `@sentry/nextjs` -- so
  // it was a silent no-op. What it was meant to ask for is already the default:
  // `config/withSentryConfig/getFinalConfigObjectBundlerUtils.js:122` applies
  // `sourcemaps.deleteSourcemapsAfterUpload: true` when the caller does not set
  // it, and `getBuildPluginOptions.js:127` scopes that deletion to `static/**`.
  // Server-side maps are never deleted (`:121`).
  webpack: {
    treeshake: {
      removeDebugLogging: true,
    },
  },
  silent: !process.env.CI,
});
