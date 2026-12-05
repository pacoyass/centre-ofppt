import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards the auth surfaces that existed only in the backend: the student
 * first-sign-in flow, the advice-only breach check, and push login alerts.
 *
 * These are source-level contract assertions, matching the style already used
 * by `signup-removal.test.js`: they pin the wiring that is easy to lose
 * silently — a route missing from the middleware allowlist, a setup token
 * escaping into persistent storage, a subscribe action losing its session
 * re-check.
 */
const root = path.resolve(import.meta.dirname, "..", "..");

function readApp(rel) {
  return fs.readFileSync(path.resolve(root, rel), "utf8");
}

const exists = (rel) => fs.existsSync(path.resolve(root, rel));

describe("student first sign-in", () => {
  it("ships the route and its client component", () => {
    // `.jsx` since Turn 314: the page renders the website layout, so it carries JSX.
    expect(exists("app/auth/student/page.jsx")).toBe(true);
    expect(exists("app/auth/student/StudentAccessClient.jsx")).toBe(true);
  });

  it("is a public auth route, so the middleware does not bounce it to /login", () => {
    // A student holds no session at this point: an entry missing from the
    // allowlist would make the whole flow unreachable.
    const proxy = readApp("proxy.js");
    const start = proxy.indexOf("const authRoutes = [");
    const allowlist = proxy.slice(start, proxy.indexOf("];", start));

    expect(allowlist).toContain('"/auth/student"');
  });

  it("reaches the student endpoints through server actions", () => {
    const actions = readApp("actions/auth.js");

    expect(actions).toMatch(/export async function studentLoginAction\(/);
    expect(actions).toMatch(/export async function studentSetupAction\(/);
    expect(actions).toContain("/auth/student-login");
    expect(actions).toContain("/auth/student-setup");
  });

  it("runs both steps on one page and keeps the setup token out of storage", () => {
    const client = readApp("app/auth/student/StudentAccessClient.jsx");

    // The setup token is a single-purpose credential: the URL would leak it via
    // history, referrers and logs; storage would leave it at rest.
    expect(client).not.toContain("localStorage");
    expect(client).not.toContain("sessionStorage");

    // A single component drives both steps, so the token never travels in a
    // query string between pages.
    expect(client).toContain("studentLoginAction");
    expect(client).toContain("studentSetupAction");
    expect(client).toContain('<input type="hidden" name="setupToken"');
  });

  it("mirrors the backend OWASP policy for live feedback", () => {
    const client = readApp("app/auth/student/StudentAccessClient.jsx");

    expect(client).toContain("v.length >= 12");
    expect(client).toContain("/[A-Z]/");
    expect(client).toContain("/[a-z]/");
    expect(client).toContain("/[0-9]/");
  });
});

describe("breach check", () => {
  const actions = readApp("actions/auth.js");

  it("is exposed as an action over the backend endpoint", () => {
    expect(actions).toMatch(
      /export async function checkPasswordBreachAction\(/,
    );
    expect(actions).toContain("/auth/check-breach");
  });

  it("fails open, so a HIBP outage never blocks a password change", () => {
    // Every failure path returns null; the backend fails open too.
    const start = actions.indexOf(
      "export async function checkPasswordBreachAction(",
    );
    const body = actions.slice(
      start,
      actions.indexOf("export async function", start + 10),
    );

    expect(body).toContain("return null;");
    expect(body).not.toContain("throw");
  });

  it("is wired into the password-choosing forms", () => {
    expect(
      readApp("app/auth/reset-password/ResetPasswordClient.jsx"),
    ).toContain("checkPasswordBreachAction");
    expect(readApp("app/auth/student/StudentAccessClient.jsx")).toContain(
      "checkPasswordBreachAction",
    );
  });
});

describe("push login alerts", () => {
  it("ships a service worker that handles push and clicks", () => {
    const worker = readApp("public/sw.js");

    expect(worker).toContain('addEventListener("push"');
    expect(worker).toContain("showNotification");
    expect(worker).toContain('addEventListener("notificationclick"');
    // A caching layer would change what the app serves without being asked for.
    expect(worker).not.toContain('addEventListener("fetch"');
  });

  it("subscribes through the DAL, which re-verifies the session and CSRF", () => {
    const dal = readApp("data-access/auth/dal.js");
    const start = dal.indexOf("export async function subscribePushDAL(");
    const body = dal.slice(start);

    expect(start).toBeGreaterThan(-1);
    expect(body).toContain("/auth/mfa/push/subscribe");
    expect(body).toContain("verifySession()");
    expect(body).toContain("getCsrfConfig()");
    expect(body).toContain("X-CSRF-Token");
  });

  it("keeps the backend fetch out of the action", () => {
    const actions = readApp("actions/auth.js");
    const start = actions.indexOf("export async function subscribePushAction(");
    const body = actions.slice(start, actions.indexOf("/**", start + 10));

    expect(body).toContain("subscribePushDAL(");
    expect(body).not.toContain("fetch(");
  });

  it("reads the VAPID public key from public env, never a private one", () => {
    const card = readApp("components/dashboard/PushNotificationsCard.jsx");

    expect(card).toContain("NEXT_PUBLIC_VAPID_PUBLIC_KEY");
    expect(card).not.toContain("VAPID_PRIVATE_KEY");
  });

  it("deletes the subscription through the DAL over DELETE, not POST", () => {
    const dal = readApp("data-access/auth/dal.js");
    const start = dal.indexOf("export async function unsubscribePushDAL(");
    const body = dal.slice(start);

    expect(start).toBeGreaterThan(-1);
    expect(body).toContain('method: "DELETE"');
    expect(body).toContain("verifySession()");
    expect(body).toContain("getCsrfConfig()");
    // 404 means "nothing to delete", which is the state the caller wanted.
    expect(body).toContain("response.status === 404");
  });

  it("clears both the browser subscription and the server row", () => {
    const card = readApp("components/dashboard/PushNotificationsCard.jsx");

    // Both halves are required: the local call alone leaves the backend
    // pushing to a dead endpoint and every send fails silently.
    expect(card).toContain(".unsubscribe()");
    expect(card).toContain("disablePushAction");
    expect(card).toContain("dispatchDisable(");
  });
});

describe("C0 — authenticated calls carry the credential explicitly", () => {
  // Stage C cannot remove the backend's cookie writes until these calls stop
  // depending on the cookie fallback (`auth.middleware.js:31-34`). The header is
  // additive: the cookie still travels, so nothing changes until the writes go.
  //
  // Asserted as two fragments rather than the whole header: the real text carries
  // a `${...}` placeholder, and putting that in a plain string here would be a
  // template placeholder that never interpolates.
  const BEARER = "Authorization: `Bearer ";

  const SITES = [
    {
      file: "data-access/auth/dal.js",
      fn: "export async function subscribePushDAL(",
      expects: [BEARER, "session.accessToken"],
    },
    {
      file: "data-access/auth/dal.js",
      fn: "export async function unsubscribePushDAL(",
      expects: [BEARER, "session.accessToken"],
    },
    {
      file: "actions/auth.js",
      fn: "export async function generatePasskeyRegistrationOptions(",
      expects: [BEARER, "session.accessToken"],
    },
    {
      file: "actions/auth.js",
      fn: "export async function verifyPasskeyRegistration(",
      expects: [BEARER, "session.accessToken"],
    },
    {
      // Conditional by design: these two have no `isAuth` guard, so a missing
      // token must omit the header rather than send `Bearer undefined`.
      file: "actions/auth.js",
      fn: "export async function revokeDevice(",
      expects: [BEARER, "accessToken ?"],
    },
    {
      file: "actions/auth.js",
      fn: "export async function revokeAllOtherSessions(",
      expects: [BEARER, "accessToken ?"],
    },
  ];

  it.each(SITES)("$file :: $fn", ({ file, fn, expects }) => {
    const source = readApp(file);
    const start = source.indexOf(fn);

    expect(start, `${fn} not found in ${file}`).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf("\n}", start));

    for (const fragment of expects) {
      expect(body, `${fn} is missing ${fragment}`).toContain(fragment);
    }
    // Additive, not a replacement: the cookie must still be sent.
    expect(body).toContain("Cookie:");
  });

  it("leaves the pre-auth invitee completion on the cookie alone", () => {
    // `completeInvitationDAL` documents that no session is required, so there is
    // no token to send — adding the header there would emit `Bearer undefined`.
    const dal = readApp("data-access/auth/dal.js");
    const start = dal.indexOf("export async function completeInvitationDAL(");
    const body = dal.slice(start, dal.indexOf("\n}", start));

    expect(body).not.toContain("Authorization");
    expect(body).not.toContain("verifySession()");
  });
});

describe("C2 — the refresh token travels in the body", () => {
  // The backend now prefers the body and keeps the cookie as a fallback
  // (`auth.controller.js`, `refresh` and `logout`). Every frontend caller has to
  // send it, or the cookie silently stays the only channel and Stage C step 5
  // cannot remove the writers.
  const CASES = [
    {
      file: "lib/auth/session.js",
      fn: "export async function refreshAccessOnly(",
      body: 'JSON.stringify({ mode: "access_only", refreshToken })',
    },
    {
      file: "proxy.js",
      fn: "if (!accessSession && refreshToken) {",
      body: 'JSON.stringify({ mode: "access_only", refreshToken })',
    },
    {
      file: "actions/auth.js",
      fn: "export async function logout(",
      body: "JSON.stringify({ refreshToken })",
    },
  ];

  it.each(CASES)("$file :: $fn", ({ file, fn, body: expected }) => {
    const source = readApp(file);
    const start = source.indexOf(fn);

    expect(start, `${fn} not found in ${file}`).toBeGreaterThan(-1);
    const block = source.slice(start, source.indexOf("\n}", start));

    expect(block).toContain(expected);
  });

  it("keeps the cookie alongside the body, so the fallback stays reachable", () => {
    // Additive: removing the cookie is step 5, not this one.
    for (const { file, fn } of CASES) {
      const source = readApp(file);
      const start = source.indexOf(fn);
      const block = source.slice(start, source.indexOf("\n}", start));

      expect(block, `${fn} no longer sends the cookie`).toMatch(
        /refreshToken=\$\{refreshToken\}|Cookie: `refreshToken/,
      );
    }
  });
});

describe("C3 — the WebAuthn ceremony cookies belong to the caller", () => {
  // The backend stopped setting and clearing these cookies, so Next has to do
  // both. If a write is missing the ceremony cannot start; if a clear is missing
  // the challenge stays replayable for the rest of its five minutes.
  const optionsAction = (fn) => {
    const source = readApp("actions/auth.js");
    const start = source.indexOf(fn);
    expect(start, `${fn} not found`).toBeGreaterThan(-1);
    return source.slice(start, source.indexOf("\n}", start));
  };

  it("writes the challenge from the response body, for registration", () => {
    const body = optionsAction(
      "export async function generatePasskeyRegistrationOptions(",
    );

    expect(body).toContain("data?.data?.challenge");
    expect(body).toContain('cookieStore.set("webauthn_challenge"');
    // It can no longer mirror a header the backend does not send.
    expect(body).not.toContain("persistBackendCookies");
  });

  it("writes the challenge and the email, for login", () => {
    const body = optionsAction(
      "export async function generatePasskeyLoginOptions(",
    );

    expect(body).toContain("data?.data?.challenge");
    expect(body).toContain('cookieStore.set("webauthn_challenge"');
    expect(body).toContain('cookieStore.set("webauthn_email", email');
    expect(body).not.toContain("persistBackendCookies");
  });

  it("clears the challenge after a successful registration", () => {
    expect(
      optionsAction("export async function verifyPasskeyRegistration("),
    ).toContain('delete("webauthn_challenge")');
  });

  it("clears both ceremony cookies after a successful login", () => {
    const body = optionsAction("export async function verifyPasskeyLogin(");

    expect(body).toContain('delete("webauthn_challenge")');
    expect(body).toContain('delete("webauthn_email")');
  });

  it("keeps forwarding the cookies the backend still reads", () => {
    // The verify handlers still take the challenge from the request cookie, so the
    // round trip is unchanged even though the writer moved.
    const body = optionsAction("export async function verifyPasskeyLogin(");

    expect(body).toContain('cookieStore.get("webauthn_challenge")');
    expect(body).toContain('cookieStore.get("webauthn_email")');
  });
});

describe("C5 — Next is the only writer of the session cookies", () => {
  it("no longer mirrors the backend's Set-Cookie headers", () => {
    const source = readApp("actions/auth.js");

    // A call, not the note that records its removal.
    expect(source).not.toMatch(/persistBackendCookies\(/);
    expect(source).not.toMatch(/,\s*backendCookies\s*\}/);
  });

  const FLOWS = [
    "export async function login(",
    "export async function completeMfaChallenge(",
    // Not exported: it is the OAuth callback, reached through `login`-adjacent
    // actions rather than called from a component.
    "async function verifyOAuthLogin(",
  ];

  it.each(FLOWS)("%s writes both cookies from the response body", (fn) => {
    const source = readApp("actions/auth.js");
    const start = source.indexOf(fn);

    expect(start, `${fn} not found`).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf("\n}", start));

    // The backend returns the tokens and nothing else, so this call is the only
    // thing that puts them in the browser — and it carries the server deadline
    // (O-4) rather than computing a window of its own.
    expect(body).toContain("await createSession(");
    expect(body).toContain("data.data.sessionExpiresAt");
  });

  it("writes the cookies with the lifetimes the backend used to set", () => {
    // `createSession` is the shape that replaced `res.cookie`, so its attributes
    // are the contract now — including the 10-minute access cookie (T1).
    const session = readApp("lib/auth/session.js");

    expect(session).toContain('cookieStore.set("refreshToken"');
    expect(session).toContain('cookieStore.set("accessToken"');
    expect(session).toContain("httpOnly: true");
    expect(session).toContain("ACCESS_TOKEN_COOKIE_MS");
  });
});

describe("O-4 — the persistent cookie expires with the session row", () => {
  it("passes the server deadline into every createSession call", () => {
    const source = readApp("actions/auth.js");
    const calls = source.match(/await createSession\([\s\S]*?\);/g) ?? [];

    // Four flows mint a session: login, MFA challenge, passkey login, OAuth.
    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call).toContain("data.data.sessionExpiresAt");
    }
  });

  it("writes the rotated cookie against that deadline, not a fresh window", () => {
    const proxy = readApp("proxy.js");

    expect(proxy).toContain("refreshSessionExpiresAt");
    expect(proxy).toContain(
      "sessionCookieAttributes(refreshRememberMe, refreshSessionExpiresAt)",
    );
  });

  it("never writes a bare 30-day window on its own", () => {
    // `now + REMEMBERED_SESSION_MS` survives only as the documented fallback
    // inside `sessionCookieAttributes`, never at a call site.
    for (const file of ["lib/auth/session.js", "proxy.js"]) {
      expect(readApp(file), file).not.toContain("Date.now() + REMEMBERED");
    }
  });
});

describe("Stage D — one CSRF retry through both transports", () => {
  const backendFetchBody = () => {
    const source = readApp("actions/auth.js");
    const start = source.indexOf("async function backendFetch(");
    expect(start, "backendFetch not found").toBeGreaterThan(-1);
    return source.slice(start, source.indexOf("\n}\n", start));
  };

  it("uses the shared policy rather than its own copy of the rule", () => {
    // The rule lives in `lib/csrf-retry.js` so `backendFetch` and `apiRequest`
    // cannot drift apart. `apiRequest` is covered behaviourally; here it is the
    // wiring that matters — the seam calls a local adapter, which calls the shared
    // predicate.
    const source = readApp("actions/auth.js");

    expect(source).toContain(
      'import { isRetryableCsrfRejection } from "@/lib/csrf-retry"',
    );
    expect(source).toContain("isRetryableCsrfRejection(url, code)");
    expect(backendFetchBody()).toContain("isRetryableCsrfResponse");
  });

  it("retries at most once and returns the first response if the handshake fails", () => {
    const body = backendFetchBody();

    expect(body).toContain("if (csrf.message) return response;");
    // Exactly one `return send(` — the retry. A second would be a loop.
    expect(body.match(/return send\(/g)).toHaveLength(1);
  });

  it("never treats a rejection as a logout", () => {
    // No cookie is cleared on a 403 anywhere in the seam.
    expect(backendFetchBody()).not.toMatch(/clearCookie|delete\(/);
  });
});
