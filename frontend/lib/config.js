import { resolvePublicOrigin } from "./public-url";

/**
 * Centralized frontend configuration.
 * Orchestrates environment variables for API endpoints and base URLs.
 *
 * `APP_URL` is the canonical public origin: the backend builds invitation and
 * password-reset links from `APP_URL`, and this must be the same origin or the
 * two disagree. It has no production fallback — see `assertProductionOrigin` in
 * `lib/public-url.js`, which the proxy enforces per request.
 */
const isDev = process.env.NODE_ENV === "development";
const isProd = process.env.NODE_ENV === "production";

const appUrl = resolvePublicOrigin(
  process.env.NEXT_PUBLIC_APP_URL,
  process.env.NODE_ENV,
);

const platformDomain = process.env.NEXT_PUBLIC_PLATFORM_DOMAIN;

// Precedence: an explicit URL, then a bare domain, then the app origin itself.
// Every branch is normalised and validated the same way, so the three variables
// cannot silently produce three different origins.
const platformUrl = process.env.NEXT_PUBLIC_PLATFORM_URL
  ? resolvePublicOrigin(
      process.env.NEXT_PUBLIC_PLATFORM_URL,
      process.env.NODE_ENV,
    )
  : platformDomain
    ? resolvePublicOrigin(
        `${isProd ? "https" : "http"}://${platformDomain}`,
        process.env.NODE_ENV,
      )
    : appUrl;

export const config = {
  // Internal hop, server-to-server only: the browser never calls the API, so a
  // loopback default is correct here and is not a public URL.
  API_BASE_URL: process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:5000/api",

  // The public URL of the frontend application (for links and CSP validation)
  APP_URL: appUrl,

  isDev,
  isProd,
  PLATFORM_URL: platformUrl,
};
