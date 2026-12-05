import * as Sentry from "@sentry/nextjs";

/**
 * Client-side Sentry, initialized before the app becomes interactive.
 *
 * This is Next.js's own convention (`instrumentation-client.js`, root of the
 * app), not Sentry's. It replaced `sentry.client.config.js`, which the installed
 * `@sentry/nextjs` v10 flags as deprecated:
 *
 *   "It is recommended renaming your `sentry.client.config.js` file, or moving
 *    its content to `instrumentation-client.ts`. When using Turbopack
 *    `sentry.client.config.js` will no longer work."
 *
 * That was not theoretical here. This app builds with Turbopack
 * (`next build` → `Next.js 16.3.6 (Turbopack)`), and the markers from the old
 * file (`blockAllMedia`, `replaysOnErrorSampleRate`,
 * `captureRouterTransitionStart`) were **absent from every browser chunk** while
 * the server config's were present — the browser half was wired and inert, so no
 * frontend error would ever have been reported, DSN or not.
 *
 * Everything below is the old file's content, unchanged. `beforeSend` is the only
 * thing between a caught browser error and a third party receiving the session
 * cookie, and it is asserted in `__tests__/lib/sentry-redaction.test.js`.
 */
/** Scheme followed by `//` - the only reliable test for "already absolute". */
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * A URL with its query string and fragment removed, keeping the form it arrived
 * in: an absolute URL stays absolute, a relative one stays relative.
 *
 * Returning the same shape matters. Resolving everything against `location.origin`
 * would turn `/api/x?y=1` into `http://host/api/x`, which is both noisier for a
 * receiver reading breadcrumbs and wrong for a value that was never a URL.
 *
 * `[Filtered]` - Sentry's own scrubbing placeholder (`FILTERED_VALUE` in
 * `@sentry/core` `utils/data-collection/filtering-snippets.js`) - needs no special
 * case: it contains no `?` or `#`, so it falls through the slice untouched. An
 * explicit guard for it was written first and removed, because a branch no input
 * can reach is a branch no test can distinguish - it would have read as verified
 * coverage of a placeholder that is already safe by construction. The behaviour
 * itself is still pinned by a test.
 */
function withoutQuery(raw) {
  if (typeof raw !== "string" || raw === "") return raw;

  if (ABSOLUTE_URL.test(raw)) {
    try {
      const parsed = new URL(raw);
      // `origin` also drops a userinfo pair, which a plain slice would keep.
      return parsed.origin + parsed.pathname;
    } catch {
      // Malformed absolute URL: fall through to slicing, never throw.
    }
  }

  const cut = raw.search(/[?#]/);
  if (cut === -1) return raw;
  // Nothing safe to keep when the whole value is the query.
  if (cut === 0) return "";
  return raw.slice(0, cut);
}

Sentry.init({
  // `NEXT_PUBLIC_*` is frozen at build time, so changing the DSN means a rebuild,
  // not a restart.
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN || "",

  // Stated explicitly rather than left to the SDK. `@sentry/nextjs` already falls
  // back to `NODE_ENV` (`server/index.js:87`, `client/index.js:55`,
  // `edge/index.js:54`), so this matches the value it would have chosen -- a
  // frontend event proved that by carrying `environment: development` before this
  // option existed. Naming it keeps the frontend and the backend readable as a
  // pair, and there is deliberately no fallback of our own: Next.js always sets
  // `NODE_ENV`, for `next dev` and `next build` alike.
  environment: process.env.NODE_ENV,

  // v11 removed `sendDefaultPii` and made collection *more* permissive by default:
  // with `dataCollection` unset it now sends user info, cookies, request and response
  // bodies, and database query data, where v10's `sendDefaultPii: false` sent none of
  // them ("Data Collection", v10-to-v11 migration guide). This block is the
  // v10-equivalent baseline the guide publishes, so the SDK still attaches nothing
  // personal on its own before `beforeSend` below is consulted.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: {
      request: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
      response: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
    },
    httpBodies: [],
    urlQueryParams: { deny: ["forwarded", "-ip", "remote-", "via", "-user"] },
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    graphQL: { document: false, variables: false },
  },

  tracesSampleRate: process.env.NODE_ENV === "development" ? 1.0 : 0.1,

  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,

  enableLogs: true,

  debug: false,

  integrations: [
    // Replay records the DOM, which no `beforeSend` can sanitize. These two
    // options are the protection: every string is masked and no image or video
    // is uploaded.
    Sentry.replayIntegration({
      maskAllText: true,
      blockAllMedia: true,
    }),
  ],

  beforeSend(event) {
    if (event.request) {
      delete event.request.cookies;
      if (event.request.headers) {
        // A browser cannot set `Cookie` from script, so this is normally absent -
        // but the server and edge configs delete it, and a client that does not
        // is one place the value could survive if it ever appears. Deleting the
        // `request.cookies` object above does **not** remove the header.
        //
        // No response handling here: the browser reports no response context, and
        // `set-cookie` is a response header, so deleting it from `request.headers`
        // would be a no-op that reads like protection.
        delete event.request.headers.cookie;
      }
    }
    return event;
  },

  /**
   * Breadcrumbs are recorded before an event exists, so `beforeSend` never sees
   * them: `addBreadcrumb` (`@sentry/core` `build/esm/breadcrumbs.js`) applies this
   * callback at capture time and `null` drops the breadcrumb. That is the only
   * place a fetch breadcrumb's URL can be cleaned.
   *
   * The SDK's `maskAllText` / `blockAllMedia` above are Replay options; they do
   * not touch breadcrumbs, so a query string like `?emailVerified=false` or a
   * future `?token=...` would otherwise be stored verbatim and shipped with every
   * later event.
   *
   * Scope is network breadcrumbs only. `console` and `ui.click` are left exactly
   * as they are: sanitizing them here would be hiding output rather than deciding
   * what may be logged, and the one noisy call in this app was fixed at its source
   * instead (`hooks/use-check-session.js` no longer logs on every heartbeat).
   */
  beforeBreadcrumb(breadcrumb) {
    const category = breadcrumb?.category;
    if (category !== "fetch" && category !== "xhr") return breadcrumb;

    const data = breadcrumb.data;
    if (!data || typeof data !== "object") return breadcrumb;

    const cleaned = withoutQuery(data.url);
    // Written even when the result is the empty string: a value that was only a
    // query has nothing safe left to keep, and leaving it untouched would ship
    // exactly the parameters this callback exists to remove. Non-strings
    // (`null`, numbers) are left alone by this guard.
    if (typeof cleaned === "string") data.url = cleaned;

    // `method`, `status_code` and every other key stay as the SDK set them.
    return breadcrumb;
  },
});

// Without this export the SDK cannot instrument client-side navigations.
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
