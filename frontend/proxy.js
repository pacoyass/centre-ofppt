import { NextResponse } from "next/server";
import { verifyAccessToken } from "./lib/auth/session";
import {
  ACCESS_TOKEN_COOKIE_MS,
  sessionCookieAttributes,
} from "./lib/auth/session-policy";
import {
  assertProductionOrigin,
  isLocalHttpOrigin,
  resolvePublicOrigin,
} from "./lib/public-url";
import {
  resolveWorkspaceTarget,
  WORKSPACE_COOKIE,
} from "./lib/workspaces/workspaces";

// Configuration for local endpoints and URLs
const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:5000/api";
const isDev = process.env.NODE_ENV === "development";

const apiOrigin = new URL(API_BASE_URL).origin;
const wsOrigin = apiOrigin.replace(/^http/, "ws");
const APP_URL = resolvePublicOrigin(
  process.env.NEXT_PUBLIC_APP_URL,
  process.env.NODE_ENV,
);
// True when this build is served over plain http on this machine — the
// pre-deployment setup (`npm run build` then `npm start` on localhost). It can
// never be true for a deployment, whose origin is a public https host.
const LOCAL_HTTP = isLocalHttpOrigin(APP_URL);
// Route Categories
const authRoutes = [
  "/auth/login",
  // Student first sign-in: the identifier is a student number, not an email, and
  // success leads to the mandatory setup step. A student holds no session at this
  // point, so without this entry the middleware would bounce the page to /login.
  "/auth/student",
  "/auth/forgot-password",
  "/auth/reset-password",
  "/auth/verify-email",
  // Invitation acceptance. A first-time invitee has no session, so without this
  // entry the catch-all below would redirect the e-mailed link to a bare
  // /auth/login and silently drop the token.
  "/auth/invite/accept",
];
/**
 * Auth routes that must render for both signed-out and signed-in visitors.
 *
 * Every other entry in `authRoutes` bounces an active session into its
 * workspace, which is right for a login or reset form. The acceptance page is
 * different: it also serves the existing-account path, where the invitee has
 * just signed in and must come back to this same URL to link the role.
 */
const sessionNeutralRoutes = ["/auth/invite/accept"];
const publicRoutes = ["/", "/privacy", "/terms", "/threat-model", "/appeal"];

/**
 * Next.js 16 Middleware.
 * Handles CSP, Session Verification, and Proactive Token Rotation.
 */
export default async function proxy(request) {
  // Deployment guard. A production runtime without a public origin must fail
  // here, loudly, rather than serve pages whose links point at localhost. It
  // runs per request on purpose: `next build` also runs with NODE_ENV=production
  // and a developer's local `.env.local`, and refusing to build is the wrong
  // failure.
  //
  // `allowLocalHttp` covers the pre-deployment phase: a production build served
  // over plain http on this machine. It only ever accepts a loopback http
  // origin, which a real deployment never has.
  assertProductionOrigin(
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NODE_ENV,
    {
      allowLocalHttp: LOCAL_HTTP,
    },
  );

  const nonce = btoa(globalThis.crypto.randomUUID());
  // `style-src` allows inline styles and carries no nonce on purpose: the
  // animated components set style attributes from JavaScript, which a nonce can
  // never cover, and a nonce anywhere in `style-src` makes `'unsafe-inline'` be
  // ignored (CSP3). Without this the browser blocks those styles and logs a CSP
  // violation per element (Lighthouse errors-in-console + inspector-issues).
  // Scripts are unaffected: `script-src` stays nonce-only with strict-dynamic.
  const cspHeader = `
    default-src 'self';
 script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://accounts.google.com https://ssl.gstatic.com ${APP_URL} ${isDev ? "'unsafe-eval'" : ""};
    style-src 'self' 'unsafe-inline' https://accounts.google.com https://fonts.googleapis.com;
    img-src 'self' blob: data: ${apiOrigin} https://www.gravatar.com https://lh3.googleusercontent.com https://grainy-gradients.vercel.app https://images.unsplash.com;
    font-src 'self' https://fonts.gstatic.com;
    object-src 'none';
    base-uri 'self';
    form-action 'self';
    frame-ancestors 'none';
    frame-src 'self' https://accounts.google.com;
    connect-src 'self' https://accounts.google.com ${apiOrigin} ${wsOrigin};
    ${isDev || LOCAL_HTTP ? "" : "block-all-mixed-content;"}
    ${isDev || LOCAL_HTTP ? "" : "upgrade-insecure-requests;"}
  `
    .replace(/\s{2,}/g, " ")
    .trim();

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", cspHeader);

  const { pathname } = request.nextUrl;

  // Phase 3: public self-registration is removed. The retired route points at
  // the login page permanently rather than relying on a transient redirect.
  if (pathname === "/auth/signup") {
    return NextResponse.redirect(new URL("/auth/login", request.url), 308);
  }

  const isAuthRoute = authRoutes.includes(pathname);

  const accessToken = request.cookies.get("accessToken")?.value;
  const refreshToken = request.cookies.get("refreshToken")?.value;

  let shouldClearCookies = false;

  // 1. Verify Session
  const accessSession = await verifyAccessToken(accessToken);
  if (
    isAuthRoute &&
    accessSession &&
    !sessionNeutralRoutes.includes(pathname)
  ) {
    // A-1-g + §B.4: route from the full role set, but honour a remembered
    // workspace when the session may actually open it. A stale or forbidden
    // `workspace` cookie fails closed to the highest-precedence allowed
    // workspace, so a revoked role can never be replayed into a shell it no
    // longer holds. This never re-authenticates and never alters the session's
    // roles — every route keeps its own requireRole gate.
    const roles =
      Array.isArray(accessSession.roles) && accessSession.roles.length > 0
        ? accessSession.roles
        : [accessSession.role].filter(Boolean);
    const target = resolveWorkspaceTarget({
      user: { roles, role: accessSession.role },
      pathname,
      requested: request.cookies.get(WORKSPACE_COOKIE)?.value,
    });
    const response = NextResponse.redirect(
      new URL(target ? target.href : "/", request.url),
    );
    response.headers.set("Content-Security-Policy", cspHeader);
    return response;
  }

  if (accessToken && !accessSession) {
    shouldClearCookies = true;
  }

  if (accessSession) {
    const response = NextResponse.next({
      request: { headers: requestHeaders },
    });
    response.headers.set("Content-Security-Policy", cspHeader);
    response.headers.set("x-nonce", nonce);
    return response;
  }

  // 2. Token Refresh Logic
  let newAccessToken = null;
  let newRefreshToken = null;
  let refreshRememberMe = null;
  // O-4: the row's absolute deadline, so the rotated cookie is written against
  // the instant the session actually ends rather than a fresh window.
  let refreshSessionExpiresAt = null;

  if (!accessSession && refreshToken) {
    try {
      const userAgent = request.headers.get("user-agent") || "";
      const origin = request.headers.get("origin") || APP_URL;
      const refreshRes = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: "POST",
        headers: {
          Origin: origin,
          "User-Agent": userAgent,
          "Content-Type": "application/json",
          Cookie: `refreshToken=${refreshToken}`,
        },
        body: JSON.stringify({ mode: "access_only", refreshToken }),
      });

      if (refreshRes.ok) {
        const data = await refreshRes.json();
        if (data.status === "success" && data.data.accessToken) {
          newAccessToken = data.data.accessToken;
          newRefreshToken = data.data.refreshToken;
          refreshRememberMe = data.data.rememberMe;
          refreshSessionExpiresAt = data.data.sessionExpiresAt;
          shouldClearCookies = false;
        }
      } else if (refreshRes.status < 500) {
        shouldClearCookies = true;
      }
    } catch (err) {
      console.error("[Proxy] Refresh critical failure:", err);
    }
  }

  // 3. Response Strategy
  let response;

  // `newAccessToken` belongs in this condition. Without it the middleware answers
  // a *successful* refresh with a redirect to the login page: the browser receives
  // the new cookies and then follows 307 -> /auth/login -> "already signed in"
  // redirect back to the workspace it was already on. A client-side navigation
  // cannot show that round trip, so the click appears to do nothing until a hard
  // reload. Only a refresh that actually failed may bounce the request.
  if (!isAuthRoute && !publicRoutes.includes(pathname) && !newAccessToken) {
    response = NextResponse.redirect(new URL("/auth/login", request.nextUrl));
  } else {
    // Inject refreshed token into the downstream request
    if (newAccessToken) {
      requestHeaders.set("Authorization", `Bearer ${newAccessToken}`);
      const otherCookies = request.cookies
        .getAll()
        .filter((c) => c.name !== "accessToken")
        .map((c) => `${c.name}=${c.value}`)
        .join("; ");
      requestHeaders.set(
        "Cookie",
        `${otherCookies}; accessToken=${newAccessToken}`,
      );
    }
    response = NextResponse.next({ request: { headers: requestHeaders } });
  }

  // Security Headers
  response.headers.set("Content-Security-Policy", cspHeader);
  response.headers.set("x-nonce", nonce);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");

  // Cookie Updates
  if (newAccessToken) {
    response.cookies.set("accessToken", newAccessToken, {
      httpOnly: true,
      secure: !isDev,
      expires: new Date(Date.now() + ACCESS_TOKEN_COOKIE_MS),
      sameSite: "lax",
      path: "/",
    });
    if (newRefreshToken) {
      response.cookies.set("refreshToken", newRefreshToken, {
        httpOnly: true,
        secure: !isDev,
        sameSite: "lax",
        path: "/",
        // The rotated cookie keeps the policy of the session it replaces: a
        // remembered session stays persistent, a session-only one stays a
        // cookie the browser drops on close. A missing `rememberMe` in the
        // refresh response therefore falls back to the session cookie. `expires`
        // comes from the row's own deadline, so a rotation cannot extend it.
        ...sessionCookieAttributes(refreshRememberMe, refreshSessionExpiresAt),
      });
    }
  } else if (shouldClearCookies) {
    response.cookies.delete("accessToken");
    response.cookies.delete("refreshToken");
  }

  return response;
}

export const config = {
  matcher: [
    // `/.well-known/` is excluded on purpose: RFC 8615 reserves it for
    // machine-readable documents that any client must be able to fetch without
    // credentials. Without this exclusion the session gate below answered
    // `/.well-known/ard.json` with a 307 to `/auth/login`, so the file in
    // `public/` was unreachable and an agent (or Lighthouse) received the sign-in
    // HTML where it expected JSON. Nothing secret belongs in that namespace, so
    // bypassing the gate there widens nothing.
    //
    // `/monitoring` is excluded for the same reason, and it failed the same way.
    // It is Sentry's tunnel path (`tunnelRoute` in `next.config.mjs`), and the SDK
    // sends *every* frontend event there as a POST. Gated, it was answered with
    // `307 Location: /auth/login` (measured), and a 307 preserves the method, so
    // the envelope was re-POSTed to the login page and no browser event ever
    // reached Sentry - with nothing wrong in the DSN, the CSP or the SDK.
    //
    // It has to be this matcher, not a rewrite: the tunnel is an `afterFiles`
    // rewrite, and Next.js checks middleware before those
    // (`rewrites.md`, "The order Next.js routes are checked is"). Matching
    // `monitoring` followed by `/` or the end keeps `/monitoringsomething` gated.
    "/((?!api|_next/|static/|monitoring(?:/|$)|\\.well-known/|.*\\.(?:png|svg|ico|jpg|jpeg|webp|avif|woff2?|css|js|map|txt)$).*)",
  ],
};
