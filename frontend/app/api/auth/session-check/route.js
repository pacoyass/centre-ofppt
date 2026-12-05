import { NextResponse } from "next/server";
import { verifySession } from "@/data-access/auth/dal";
import { SessionBackendUnavailableError } from "@/lib/auth/session";

/**
 * GET /api/auth/session-check
 * Lightweight endpoint for the client-side useCheckSession hook.
 *
 * This endpoint answers a question with **three** possible answers, and the
 * status code is what carries the difference:
 *
 * | Situation | Status | Body |
 * | --- | --- | --- |
 * | Session valid | 200 | `isLoggedIn: true` |
 * | Token rejected by the API (4xx) | 200 | `isLoggedIn: false` |
 * | API unreachable, or answered 5xx | 503 | `isLoggedIn: null` |
 * | Unexpected failure here | 500 | `isLoggedIn: null` |
 *
 * It used to answer two, because `verifySession` could not tell a revoked token
 * from an unreachable API - both arrived as `isAuth: false`, so a backend blip
 * was reported as a logout and the hook bounced a signed-in user to the login
 * page. `decrypt` now distinguishes them and this handler maps that to 503.
 *
 * Note the two failure bodies carry `isLoggedIn: null`, never `false`: a client
 * that ignores the status code must not be able to read a backend outage as a
 * logout. The hook checks `res.ok` as well, so this is the second of two guards
 * rather than the only one.
 *
 * No caching directive is needed: `GET` route handlers are dynamic by default
 * from Next 15 on, so a 503 cannot be cached and replayed after recovery.
 */
export async function GET() {
  try {
    const session = await verifySession();
    return NextResponse.json({
      isLoggedIn: session.isAuth,
      role: session.role || null,
      roles: session.roles || (session.role ? [session.role] : []),
    });
  } catch (error) {
    if (error instanceof SessionBackendUnavailableError) {
      // The API could not be reached or answered 5xx. The session state is
      // unknown, not expired.
      return NextResponse.json(
        { isLoggedIn: null, reason: "backend_unavailable" },
        { status: 503 },
      );
    }

    // Anything else is a bug here, and is equally not a verdict on the session.
    console.error("[session-check] Unexpected failure:", error);
    return NextResponse.json(
      { isLoggedIn: null, reason: "internal_error" },
      { status: 500 },
    );
  }
}
