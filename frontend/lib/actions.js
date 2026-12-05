import { cookies } from "next/headers";
import { config } from "./config";
import { clientIdentityHeaders } from "./security/client-identity";

/**
 * Helper: Fetch CSRF token and prepare cookie headers for backend requests from Server Actions.
 */
export async function getCsrfConfig() {
  const cookieStore = await cookies();

  // Call the internal CSRF endpoint
  // We use the full APP_URL to ensure it goes through the Next.js request boundary
  const csrfResponse = await fetch(`${config.APP_URL}/api/auth/csrf`, {
    headers: {
      Cookie: cookieStore.toString(),
      "x-action-secret": process.env.INTERNAL_ACTION_SECRET,
      ...(await clientIdentityHeaders()),
    },
    cache: "no-store",
  });

  if (!csrfResponse.ok) {
    return { message: "Failed to obtain CSRF token from internal API" };
  }

  const data = await csrfResponse.json();
  const csrfToken = data.csrfToken;

  if (!csrfToken) {
    return { message: "Empty CSRF token received" };
  }

  const csrfCookies = csrfResponse.headers.getSetCookie();
  const csrfCookiePairs = csrfCookies
    .map((cookie) => cookie.split(";", 1)[0])
    .filter((cookie) => {
      const name = cookie.slice(0, cookie.indexOf("="));
      return name === "ps-csrf-token" || name === "ps-anon-id";
    });
  const responseCookieNames = new Set(
    csrfCookiePairs.map((cookie) => cookie.slice(0, cookie.indexOf("="))),
  );

  // Prepare the cookie header for the BACKEND (Express)
  // We must include the existing session cookies AND the new/existing CSRF secret
  const existingCookies = cookieStore
    .getAll()
    .filter((c) => !responseCookieNames.has(c.name))
    .map((c) => `${c.name}=${c.value}`)
    .filter(Boolean);

  return {
    csrfToken,
    // The CSRF token is bound to ps-anon-id for anonymous mutations. Both
    // cookies must travel together on the server-to-backend request.
    cookieHeader: [...existingCookies, ...csrfCookiePairs].join("; "),
    backendCookies: csrfCookies,
  };
}

// Stage D's retry policy lives in `lib/csrf-retry.js`, which has no imports so
// that both transports — and the tests — can share one rule without pulling in
// `next/headers`.
