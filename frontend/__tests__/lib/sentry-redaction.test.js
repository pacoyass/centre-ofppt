import { describe, expect, it, vi } from "vitest";

/**
 * What Sentry is allowed to receive.
 *
 * `beforeSend` is the only thing standing between a caught error and a third
 * party receiving the cookies, the bearer token and the request body that
 * produced it. There are four such hooks — this repository's three Next.js
 * configs and the API's `index.js` — and until this file none of them was
 * covered by a test: the redaction suites that did exist
 * (`audit-redaction.test.js`, `logger.test.js`) cover two *other* mechanisms.
 *
 * That gap is inert while the DSN is unset, and load-bearing the moment it is:
 * the warnings and flashes show a deployment enabling Sentry and no test
 * objecting if the redaction were removed. The events below therefore carry
 * everything a real request carries, and each config is asserted against
 * exactly the redaction it implements — the three are deliberately not
 * identical, and the differences are asserted rather than smoothed over.
 */
const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  replayIntegration: vi.fn(() => ({ name: "Replay" })),
  captureException: vi.fn(),
  captureRequestError: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => sentry);

/** An event shaped like one a caught request error produces. */
const eventWithEverything = () => ({
  request: {
    cookies: { refreshToken: "raw-refresh-cookie" },
    headers: {
      authorization: "Bearer header-token",
      "x-action-secret": "action-secret-value",
      // The signed client identity (Turn 333). The first is the caller's address
      // in clear; `sendDefaultPii: false` says no personal data leaves, so it
      // must not survive into an event.
      "x-client-ip": "203.0.113.7",
      "x-client-ip-signature": "hmac-value",
      "x-client-ip-issued-at": "1700000000",
      cookie: 'refreshToken=raw-refresh-cookie; g_state={"i_l":0}',
      "user-agent": "vitest",
    },
    data: { password: "hunter2", token: "reset-token-value" },
  },
  // A response is a different object: `Event` has no `response` field, so response
  // data lives under `contexts.response` with its own headers and its own cookies.
  // Written with a `g_state` value on purpose - it is a cookie name that matches no
  // sensitive snippet, so the SDK's name-based filtering would leave it in clear.
  contexts: {
    response: {
      status_code: 200,
      headers: {
        "set-cookie": 'refreshToken=raw-refresh-cookie; g_state={"i_l":0}',
        cookie: 'g_state={"i_l":0}',
        "content-type": "application/json",
      },
      cookies: { g_state: '{"i_l":0}' },
    },
  },
  extra: { __serialized__: { anything: "at all" }, keepMe: "ordinary context" },
});

/** Imports one config and returns the options it handed to `Sentry.init`. */
async function optionsFor(name) {
  vi.resetModules();
  sentry.init.mockClear();

  // The browser config is `instrumentation-client.js`, Next.js's own convention.
  // It used to be `sentry.client.config.js`, which `@sentry/nextjs` v10 flags as
  // deprecated and which Turbopack silently ignored - the build produced browser
  // chunks without any of its markers, so the client half never initialized.
  if (name === "client") await import("../../instrumentation-client.js");
  else if (name === "server") await import("../../sentry.server.config.js");
  else await import("../../sentry.edge.config.js");

  expect(
    sentry.init,
    `${name} must call init exactly once`,
  ).toHaveBeenCalledTimes(1);
  return sentry.init.mock.calls[0][0];
}

describe("every config refuses default PII", () => {
  // v11 removed `sendDefaultPii` and made collection *more* permissive by default, so
  // the guarantee is expressed through `dataCollection` now. These assertions pin the
  // v10-equivalent baseline the official migration guide publishes: every category that
  // can carry personal data stays off, and the two filter-capable ones deny the
  // credential-shaped set rather than forwarding it. This replaces one assertion with
  // nine per config, so the migration tightened this test rather than relaxing it.
  const SENSITIVE = ["forwarded", "-ip", "remote-", "via", "-user"];

  it.each([
    "client",
    "server",
    "edge",
  ])("%s disables the personal-data categories", async (name) => {
    const options = await optionsFor(name);

    // The removed option must never return as a silent no-op.
    expect(options.sendDefaultPii).toBeUndefined();
    expect(options.dataCollection).toMatchObject({
      userInfo: false,
      cookies: false,
      httpBodies: [],
      databaseQueryData: false,
      genAI: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
    });
  });

  it.each([
    "client",
    "server",
    "edge",
  ])("%s denies the credential-shaped headers and query keys", async (name) => {
    const options = await optionsFor(name);
    const { httpHeaders, urlQueryParams } = options.dataCollection;

    expect(httpHeaders.request.deny).toEqual(SENSITIVE);
    expect(httpHeaders.response.deny).toEqual(SENSITIVE);
    expect(urlQueryParams.deny).toEqual(SENSITIVE);
  });
});

describe("every config strips the session cookie", () => {
  it.each([
    "client",
    "server",
    "edge",
  ])("%s deletes request.cookies", async (name) => {
    const options = await optionsFor(name);
    const event = eventWithEverything();

    options.beforeSend(event);

    // The refresh token is a credential: it mints new sessions.
    expect(event.request.cookies).toBeUndefined();
  });
});

describe("the server-side configs strip the request credentials", () => {
  it.each(["server", "edge"])("%s deletes the auth headers", async (name) => {
    const options = await optionsFor(name);
    const event = eventWithEverything();

    options.beforeSend(event);

    expect(event.request.headers.authorization).toBeUndefined();
    expect(event.request.headers["x-action-secret"]).toBeUndefined();
    // Untouched: a non-credential header must survive, or every event becomes
    // undiagnosable.
    expect(event.request.headers["user-agent"]).toBe("vitest");
  });

  it.each([
    "server",
    "edge",
  ])("%s deletes the signed client identity", async (name) => {
    // `x-client-ip` carries the caller's address in clear. `sendDefaultPii:
    // false` says this process sends no personal data; a header carrying the
    // address would contradict it on every single event.
    const options = await optionsFor(name);
    const event = eventWithEverything();

    options.beforeSend(event);

    expect(event.request.headers["x-client-ip"]).toBeUndefined();
    expect(event.request.headers["x-client-ip-signature"]).toBeUndefined();
    expect(event.request.headers["x-client-ip-issued-at"]).toBeUndefined();
    expect(JSON.stringify(event.request.headers)).not.toContain("203.0.113.7");
  });

  it.each(["server", "edge"])("%s deletes the CSRF token", async (name) => {
    // The API treats this header as a credential (it is in the backend's delete
    // list). Leaving it here was an inconsistency between the four hooks.
    const options = await optionsFor(name);
    const event = eventWithEverything();
    event.request.headers["x-csrf-token"] = "csrf-value";

    options.beforeSend(event);

    expect(event.request.headers["x-csrf-token"]).toBeUndefined();
  });

  it.each(["server", "edge"])("%s deletes the Cookie headers", async (name) => {
    // `request.cookies` is deleted above, but the header is a separate field and
    // survives that. The SDK filters cookie *names* by substring, so a cookie
    // named without a sensitive term would otherwise travel in clear - which is
    // exactly what `g_state` did in production.
    const options = await optionsFor(name);
    const event = eventWithEverything();

    options.beforeSend(event);

    expect(event.request.headers.cookie).toBeUndefined();
    expect(JSON.stringify(event.request)).not.toContain("g_state");
  });

  it.each([
    "server",
    "edge",
  ])("%s clears the response context", async (name) => {
    // `set-cookie` is a *response* header. Deleting it from `request.headers`
    // was a no-op that read like protection: a request never carries it. The
    // real location is `contexts.response`, which is a separate object, and it
    // has its own `cookies` field besides `headers`.
    const options = await optionsFor(name);
    const event = eventWithEverything();

    options.beforeSend(event);

    expect(event.contexts.response.headers["set-cookie"]).toBeUndefined();
    expect(event.contexts.response.headers.cookie).toBeUndefined();
    expect(event.contexts.response.cookies).toBeUndefined();
    expect(JSON.stringify(event.contexts.response)).not.toContain("g_state");
    // Ordinary response data survives, or the event stops being diagnosable.
    expect(event.contexts.response.status_code).toBe(200);
    expect(event.contexts.response.headers["content-type"]).toBe(
      "application/json",
    );
  });

  it("the server config replaces the body rather than dropping it", async () => {
    const options = await optionsFor("server");
    const event = eventWithEverything();

    options.beforeSend(event);

    // A body can carry a password, a reset token or a temporary credential.
    // Replacing it keeps the event shape an operator reads, without the values.
    expect(event.request.data).toBe("[REDACTED]");
  });

  it("the server config drops the SDK's serialized extra", async () => {
    const options = await optionsFor("server");
    const event = eventWithEverything();

    options.beforeSend(event);

    expect(event.extra.__serialized__).toBeUndefined();
    expect(event.extra.keepMe).toBe("ordinary context");
  });
});

describe("the browser config keeps its own protection", () => {
  it("redacts cookies and nothing else it was not given", async () => {
    const options = await optionsFor("client");
    const event = eventWithEverything();

    options.beforeSend(event);

    expect(event.request.cookies).toBeUndefined();
    // The Cookie header is deleted too, on the same terms as the server configs:
    // deleting the parsed object does not remove the header.
    expect(event.request.headers.cookie).toBeUndefined();
    expect(JSON.stringify(event.request)).not.toContain("g_state");
    // The browser config still has no header or body redaction beyond that. That
    // is the current state, asserted so a change to it is deliberate rather than
    // accidental; what covers the browser is the masked replay below.
    expect(event.request.headers.authorization).toBe("Bearer header-token");
    expect(event.request.data.password).toBe("hunter2");
  });

  it("masks all text and blocks all media in the session replay", async () => {
    // Replay records the DOM, which no `beforeSend` can sanitize. These two
    // options are the protection: every string is replaced with a mask and no
    // image or video is uploaded.
    const options = await optionsFor("client");

    expect(sentry.replayIntegration).toHaveBeenCalledWith(
      expect.objectContaining({ maskAllText: true, blockAllMedia: true }),
    );
    expect(options.integrations).toHaveLength(1);
  });
});

describe("a Sentry with no DSN never activates", () => {
  it.each([
    "client",
    "server",
    "edge",
  ])("%s falls back to an empty DSN rather than undefined", async (name) => {
    const options = await optionsFor(name);

    // `init` with an empty DSN is the SDK's documented off switch. Asserting
    // the fallback keeps "Sentry is off in this environment" a fact the code
    // states, instead of one inferred from an unset variable.
    expect(options.dsn).toBe(process.env.SENTRY_DSN || "");
    expect(typeof options.dsn).toBe("string");
  });
});

describe("the hook survives an event with no request", () => {
  it.each([
    "client",
    "server",
    "edge",
  ])("%s returns the event unchanged", async (name) => {
    const options = await optionsFor(name);
    const event = { message: "no request attached" };

    // `beforeSend` runs on every event, and not all carry a request. A throw
    // here loses the event entirely.
    expect(() => options.beforeSend(event)).not.toThrow();
    expect(options.beforeSend(event)).toEqual({
      message: "no request attached",
    });
  });
});

/**
 * Breadcrumb URLs.
 *
 * `beforeSend` never sees these: a breadcrumb is recorded at capture time by
 * `addBreadcrumb`, which applies `beforeBreadcrumb` and drops the result when the
 * callback returns `null`. So the URL a fetch breadcrumb carries is whatever the
 * callback leaves on it — and the SDK's Replay masking (`maskAllText`,
 * `blockAllMedia`) does not apply here at all.
 *
 * The real defect this guards is open-ended: production events held
 * `/superadmin/users?emailVerified=false&_rsc=…` and `/api/notifications?limit=5`.
 * None of those values is a credential, but nothing bounded what could arrive
 * later — `?token=…`, `?email=…`, `?code=…` would have been stored verbatim and
 * shipped with every subsequent event in the buffer.
 */
describe("fetch breadcrumb URLs lose their query, keep their shape", () => {
  /** Runs one breadcrumb through the client's real callback. */
  async function through(crumb) {
    const options = await optionsFor("client");
    expect(
      options.beforeBreadcrumb,
      "instrumentation-client.js must define beforeBreadcrumb",
    ).toBeTypeOf("function");
    return options.beforeBreadcrumb(crumb);
  }

  const fetchCrumb = (url, extra = {}) => ({
    category: "fetch",
    type: "http",
    data: { url, method: "GET", status_code: 200, ...extra },
  });

  it("strips the query from an absolute URL", async () => {
    const out = await through(
      fetchCrumb(
        "https://app.example/superadmin/users?emailVerified=false&_rsc=abc123",
      ),
    );

    expect(out.data.url).toBe("https://app.example/superadmin/users");
  });

  it("strips the query from a relative URL and keeps it relative", async () => {
    // Resolving against `location.origin` would have produced an absolute URL
    // here. The breadcrumb has to keep the form it arrived in.
    const out = await through(fetchCrumb("/api/notifications?limit=5"));

    expect(out.data.url).toBe("/api/notifications");
  });

  it("strips both query and fragment", async () => {
    expect((await through(fetchCrumb("/a?b=1#frag"))).data.url).toBe("/a");
    expect((await through(fetchCrumb("https://x.example/a#f"))).data.url).toBe(
      "https://x.example/a",
    );
  });

  it("turns a query-only URL into an empty string", async () => {
    // Nothing safe is left to keep, and keeping the original would ship exactly
    // the parameters this callback exists to remove.
    const out = await through(fetchCrumb("?a=1"));

    expect(out.data.url).toBe("");
  });

  it("leaves `[Filtered]` exactly as it is", async () => {
    // Sentry's own scrubbing placeholder is not a URL. Resolving it would have
    // produced `http://host/[Filtered]`.
    const out = await through(fetchCrumb("[Filtered]"));

    expect(out.data.url).toBe("[Filtered]");
  });

  it("preserves method and status code", async () => {
    const out = await through(fetchCrumb("/x?y=1"));

    expect(out.data.method).toBe("GET");
    expect(out.data.status_code).toBe(200);
  });

  it.each([
    ["missing data", { category: "fetch" }],
    ["null data", { category: "fetch", data: null }],
    ["missing url", { category: "fetch", data: { method: "GET" } }],
    ["null url", { category: "fetch", data: { url: null } }],
    ["numeric url", { category: "fetch", data: { url: 42 } }],
    ["empty url", { category: "fetch", data: { url: "" } }],
    [
      "malformed absolute",
      { category: "fetch", data: { url: "https://[bad" } },
    ],
  ])("survives %s without throwing", async (_label, crumb) => {
    expect(await through(crumb)).toBe(crumb);
  });

  it.each([
    "console",
    "ui.click",
    "navigation",
    "history",
  ])("leaves a %s breadcrumb untouched", async (category) => {
    const crumb = {
      category,
      message: "SENTINEL console.log('token=abc123')",
      data: { url: "/leak?token=abc123" },
    };
    const out = await through(crumb);

    // Console and UI breadcrumbs are out of scope by decision: the console
    // noise in this app comes from its own unconditional `console.log`, and
    // hiding it here would paper over the cause.
    expect(out).toBe(crumb);
    expect(out.data.url).toBe("/leak?token=abc123");
  });

  it("cleans xhr breadcrumbs on the same terms as fetch", async () => {
    const out = await through({
      category: "xhr",
      data: { url: "/api/x?token=abc", method: "POST", status_code: 201 },
    });

    expect(out.data.url).toBe("/api/x");
    expect(out.data.method).toBe("POST");
    expect(out.data.status_code).toBe(201);
  });

  it("drops a userinfo pair from an absolute URL", async () => {
    // A string slice would have kept `user:secret@`. `origin` does not.
    const out = await through(
      fetchCrumb("https://user:secret@x.example/p?a=1"),
    );

    expect(out.data.url).toBe("https://x.example/p");
  });
});
