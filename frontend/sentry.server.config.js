import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.SENTRY_DSN || "",

  // Stated explicitly rather than left to the SDK, which already falls back to
  // `NODE_ENV` on this runtime (`@sentry/nextjs` `server/index.js:87`). The
  // backend genuinely needs the option -- `@sentry/node` has no such fallback and
  // reported `production` from a development process until it was added -- so
  // naming it on both sides keeps the two configs readable as a pair.
  environment: process.env.NODE_ENV,

  // v11 removed `sendDefaultPii` and made collection *more* permissive by default
  // ("Data Collection", v10-to-v11 migration guide): unset, it now sends user info,
  // cookies, request and response bodies, and database query data. This block is the
  // v10-equivalent baseline, so this process still sends no personal data on its own
  // before `beforeSend` below is consulted.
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

  enableLogs: true,

  debug: false,

  beforeSend(event) {
    if (event.request) {
      delete event.request.cookies;
      if (event.request.headers) {
        delete event.request.headers.authorization;
        delete event.request.headers["x-action-secret"];
        delete event.request.headers["x-csrf-token"];
        // The `Cookie` header repeats what `request.cookies` holds, and deleting
        // that object does not remove the header. The SDK filters only cookie
        // *names* containing a sensitive term, so an unfiltered name - `g_state`,
        // for instance - would ship in clear.
        //
        // `set-cookie` is deliberately NOT deleted here: it is a *response* header
        // and a request never carries it. It is handled on the response context
        // below, which is a different object.
        delete event.request.headers.cookie;
        // The signed client identity this app adds when it calls the API. The
        // address is personal data and `sendDefaultPii: false` says this process
        // does not send any, so the header must not survive into an event.
        delete event.request.headers["x-client-ip"];
        delete event.request.headers["x-client-ip-signature"];
        delete event.request.headers["x-client-ip-issued-at"];
      }
      if (event.request.data) {
        event.request.data = "[REDACTED]";
      }
    }
    if (event.extra?.__serialized__) {
      delete event.extra.__serialized__;
    }

    // A response is a *separate* object. `Event` has no `response` field - only
    // `request` and `contexts` - so response data lives under `contexts.response`,
    // with its own `headers` and its own `cookies`. Nothing done to
    // `event.request` can reach it.
    const response = event.contexts?.response;
    if (response) {
      if (response.cookies) {
        delete response.cookies;
      }
      if (response.headers) {
        delete response.headers["set-cookie"];
        delete response.headers.cookie;
      }
    }

    return event;
  },
});
