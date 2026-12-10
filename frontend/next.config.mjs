// v11 moved the build-time configuration to its own entry point
// ("The `withSentryConfig` Entry Point Moved", v10-to-v11 migration guide).
import { withSentryConfig } from "@sentry/nextjs/config";

/**
 * Extra origins the dev server will answer.
 *
 * Next 16 blocks cross-origin requests to dev assets and endpoints, and the dev
 * server only allows `localhost`, its subdomains and the hostname it was started
 * with. A tunnel used to show the app to someone else is neither, so it has to be
 * listed here or its requests for `/_next/*` are refused.
 *
 * Read from the environment rather than written down because a tunnel hostname is
 * per-session and disposable: committing one would put a dead host in the
 * repository and invite the next person to edit it instead of setting a variable.
 * It comes from `.env.local`, which is not tracked.
 *
 * Entries are matched on the request's `Origin` **hostname** only - no scheme, no
 * port - so an entry is written bare, e.g. `my-tunnel-3000.uks1.devtunnels.ms`.
 * (`*` stands in for exactly one label, `**` for one or more, at the start only.)
 *
 * Unset is the normal case, and it changes nothing: `dev`, `build` and CI all keep
 * working with no origin configured.
 *
 * @see node_modules/next/dist/docs/app/api-reference/config/next-config-js/allowedDevOrigins.md
 */
const devAllowedOrigins = (process.env.DEV_ALLOWED_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(devAllowedOrigins.length > 0
    ? { allowedDevOrigins: devAllowedOrigins }
    : {}),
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
