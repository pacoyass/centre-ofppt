import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { clientIdentityHeadersFrom } from "@/lib/security/client-identity";

export async function GET(request) {
  try {
    // Proxy the request to the Backend CSRF handshake endpoint
    const response = await fetch(`${config.API_BASE_URL}/auth/csrf`, {
      method: "GET",
      headers: {
        Cookie: request.headers.get("cookie") || "",
        "x-action-secret": process.env.INTERNAL_ACTION_SECRET || "",
        // This handler is reached by the browser, so the inbound request carries
        // the real address; sign it rather than letting the API see this server.
        ...clientIdentityHeadersFrom(request.headers),
      },
      cache: "no-store",
    });

    if (!response.ok) {
      return NextResponse.json(
        { message: "Backend CSRF handshake failed" },
        { status: 500 },
      );
    }

    const data = await response.json();
    const headers = new Headers();

    // Forward the ps-csrf-token cookie set by the backend to the frontend client
    const setCookies = response.headers.getSetCookie();
    for (const cookie of setCookies) {
      headers.append("Set-Cookie", cookie);
    }

    return NextResponse.json(
      { csrfToken: data.csrfToken },
      {
        status: 200,
        headers,
      },
    );
  } catch (error) {
    console.error("[CSRF Proxy Error]", error);
    return NextResponse.json(
      { message: "Internal Server Error during CSRF handshake" },
      { status: 500 },
    );
  }
}
