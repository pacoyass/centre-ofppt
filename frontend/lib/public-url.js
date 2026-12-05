/**
 * Public-origin resolution for the frontend.
 *
 * The backend owns the origin used in e-mailed links (`APP_URL`). The frontend
 * needs the same origin for absolute URLs it builds itself — the internal CSRF
 * call, the `Origin`/`Referer` headers, and any link that leaves the app — so
 * both sides read one value and apply the same rules:
 *
 * - Development may fall back to `http://localhost:3000`, so a fresh checkout
 *   runs unconfigured.
 * - Production has no fallback. A deployment without a public origin must fail
 *   loudly instead of emitting loopback URLs that no browser can reach.
 * - The accepted value is an *origin*: scheme + host + optional port. Paths and
 *   queries are rejected because callers append absolute paths.
 *
 * `resolvePublicOrigin` runs wherever the module is loaded, including the
 * production build, so it validates shape only — a local build must not be
 * blocked by a localhost value. `assertProductionOrigin` adds the deployment
 * rules and is called at request time by the middleware.
 */

/** Used only when no value is configured outside production. */
export const DEVELOPMENT_APP_URL = "http://localhost:3000";

const LOOPBACK_HOSTNAMES = new Set(["localhost", "0.0.0.0", "::1", "[::1]"]);

/**
 * @param {string} hostname lowercased hostname
 * @returns {boolean} true when no real recipient can reach the host
 */
function isLoopbackHostname(hostname) {
  if (LOOPBACK_HOSTNAMES.has(hostname)) return true;
  if (hostname.endsWith(".localhost")) return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
  return false;
}

/**
 * True when the value is a plain-http origin on this machine.
 *
 * A local production run (`npm run build` then `npm start`) serves plain http,
 * and the app self-fetches its own origin, so `http://localhost:3000` has to be
 * accepted there. No deployment can match this test: a deployed origin is never
 * a loopback host, so allowing it cannot relax a real deployment.
 *
 * @param {string | undefined} value
 * @returns {boolean}
 */
export function isLocalHttpOrigin(value) {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Validates an origin string.
 *
 * @param {string} raw
 * @param {{ production: boolean }} options
 * @returns {string} the origin, without a trailing slash
 * @throws {Error} with a message naming the variable and the expected format
 */
function validateOrigin(raw, { production }) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(
      `Public URL must be absolute and include its scheme (received "${raw}"). ` +
        "Expected something like https://app.example.com.",
    );
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(
      `Public URL must use http:// or https:// (received "${parsed.protocol}").`,
    );
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Public URL must not contain credentials.");
  }

  if (
    (parsed.pathname !== "" && parsed.pathname !== "/") ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new Error(
      "Public URL must be an origin only, with no path, query or fragment " +
        "(for example https://app.example.com).",
    );
  }

  if (production) {
    if (parsed.protocol !== "https:") {
      throw new Error("Public URL must use https:// in production.");
    }
    if (isLoopbackHostname(parsed.hostname)) {
      throw new Error(
        `Public URL must be a public host in production (received "${parsed.hostname}"). ` +
          "Set NEXT_PUBLIC_APP_URL to the deployed frontend origin.",
      );
    }
  }

  return parsed.origin;
}

/**
 * Resolves an origin for use in links and headers.
 *
 * @param {string | undefined} value raw environment value
 * @param {string | undefined} nodeEnv `process.env.NODE_ENV`
 * @returns {string} the origin, without a trailing slash
 */
export function resolvePublicOrigin(value, nodeEnv) {
  const raw = typeof value === "string" ? value.trim() : "";

  if (raw === "") {
    if (nodeEnv === "production") {
      // Nobody's local build should reach this: `next build` is only blocked by
      // `assertProductionOrigin`, which runs per request. A production server
      // without a value gets the development origin and then fails the guard.
      return DEVELOPMENT_APP_URL;
    }
    return DEVELOPMENT_APP_URL;
  }

  return validateOrigin(raw, {
    production: false,
  });
}

/**
 * Enforces the deployment rules for a production runtime.
 *
 * Call from the request path (the middleware), never from module scope: the
 * production build runs with a local `.env.local`, and refusing to build is not
 * the failure this guard is for.
 *
 * `allowLocalHttp` exists for the pre-deployment phase only: it lets a
 * production build run over plain http on this machine (`npm run build` then
 * `npm start` against `http://localhost:3000`). It cannot weaken a deployment,
 * because it accepts nothing but a loopback http origin — and a deployed origin
 * is never loopback. Every other rule still applies.
 *
 * @param {string | undefined} value raw environment value
 * @param {string | undefined} nodeEnv `process.env.NODE_ENV`
 * @param {{ allowLocalHttp?: boolean }} [options]
 * @returns {string} the validated origin
 * @throws {Error} when production is missing an origin, or the value is not a
 *   public https origin (or a loopback http origin while `allowLocalHttp` is set)
 */
export function assertProductionOrigin(
  value,
  nodeEnv,
  { allowLocalHttp = false } = {},
) {
  if (nodeEnv !== "production") {
    return resolvePublicOrigin(value, nodeEnv);
  }

  const raw = typeof value === "string" ? value.trim() : "";

  if (raw === "") {
    throw new Error(
      "NEXT_PUBLIC_APP_URL is required in production: set it to the public " +
        "frontend origin (for example https://app.example.com). There is " +
        "deliberately no localhost fallback, because links built from it are " +
        "unreachable.",
    );
  }

  if (allowLocalHttp && isLocalHttpOrigin(raw)) {
    return validateOrigin(raw, { production: false });
  }

  return validateOrigin(raw, { production: true });
}
