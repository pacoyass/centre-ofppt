import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The two administrative reminder transports.
 *
 * The endpoints are the only place the frontend can ask for a reminder, and the
 * contract they answer with is unusual: `{ status: 'success', message }` and no
 * `data`. These tests pin what the transport does with that contract.
 *
 * - **The path and the method.** Params only, no body.
 * - **The session and CSRF checks happen inside the transport**, not in the
 *   action: an action is independently reachable.
 * - **The backend's message survives.** `409` (already verified / already
 *   enabled), `429` (inside the 24-hour cooldown) and `503` (notifications
 *   unavailable) each carry copy written for that case. Replacing it with a
 *   generic string would throw that away; the status travels with it so a caller
 *   can still tell the cases apart.
 * - **Nothing is invented on success.** The message says "queued for delivery",
 *   because a queued job is all this layer can establish.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/actions", () => ({ getCsrfConfig: vi.fn() }));
vi.mock("@/lib/config", () => ({
  config: { API_BASE_URL: "http://api.test" },
}));
vi.mock("@/data-access/auth/dal", () => ({ verifySession: vi.fn() }));

const { getCsrfConfig } = await import("@/lib/actions");
const { verifySession } = await import("@/data-access/auth/dal");
const { resendVerificationDAL, sendMfaReminderDAL } = await import(
  "@/data-access/superadmin/dal"
);

const VERIFY_PATH = "http://api.test/superadmin/users/u-9/resend-verification";
const MFA_PATH = "http://api.test/superadmin/users/u-9/mfa-reminder";

/** A response double. `ok` follows the status, as `fetch` does. */
const answer = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const lastCall = () => fetch.mock.calls[fetch.mock.calls.length - 1];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn());
  verifySession.mockResolvedValue({ isAuth: true, accessToken: "token" });
  getCsrfConfig.mockResolvedValue({
    csrfToken: "csrf",
    cookieHeader: "csrf=1",
  });
  fetch.mockResolvedValue(
    answer(200, {
      status: "success",
      message: "Verification email queued for delivery.",
    }),
  );
});

describe("the reminder transports address the right endpoints", () => {
  it("POSTs to the verification path with no body", async () => {
    await resendVerificationDAL("u-9");

    const [url, options] = lastCall();
    expect(url).toBe(VERIFY_PATH);
    expect(options.method).toBe("POST");
    // Nothing to send: the path names the account and the operation.
    expect(options.body).toBeUndefined();
  });

  it("POSTs to the two-factor path with no body", async () => {
    await sendMfaReminderDAL("u-9");

    const [url, options] = lastCall();
    expect(url).toBe(MFA_PATH);
    expect(options.method).toBe("POST");
    expect(options.body).toBeUndefined();
  });

  it("carries the access token and the CSRF token, read inside the transport", async () => {
    await resendVerificationDAL("u-9");

    expect(verifySession).toHaveBeenCalled();
    expect(getCsrfConfig).toHaveBeenCalled();
    const [, options] = lastCall();
    expect(options.headers.Authorization).toBe("Bearer token");
    expect(options.headers["X-CSRF-Token"]).toBe("csrf");
  });

  it("refuses without a session, before reaching the backend", async () => {
    verifySession.mockResolvedValue({ isAuth: false });

    const result = await resendVerificationDAL("u-9");

    expect(result).toEqual({ success: false, message: "Unauthorized" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the transport keeps the backend's own wording", () => {
  it.each([
    [409, "That email address is already verified"],
    [429, "That account was already sent this reminder in the last 24 hours"],
    [
      503,
      "Notifications are temporarily unavailable, so no reminder was queued",
    ],
  ])("passes a %i message through with its status", async (status, message) => {
    fetch.mockResolvedValue(answer(status, { status: "error", message }));

    const result = await resendVerificationDAL("u-9");

    expect(result).toEqual({ success: false, status, message });
  });

  it("reports success with the backend's message, not a stronger claim", async () => {
    fetch.mockResolvedValue(
      answer(200, {
        status: "success",
        message: "Two-factor reminder queued for delivery.",
      }),
    );

    const result = await sendMfaReminderDAL("u-9");

    expect(result).toEqual({
      success: true,
      message: "Two-factor reminder queued for delivery.",
    });
    // Never "sent" or "delivered": the job is queued, nothing more.
    expect(JSON.stringify(result)).not.toMatch(/sent|delivered/i);
  });

  it("falls back to its own message only when the backend sent none", async () => {
    fetch.mockResolvedValue(answer(500, { status: "error" }));

    const result = await sendMfaReminderDAL("u-9");

    expect(result.success).toBe(false);
    expect(result.message).toBe("Failed to queue the two-factor reminder");
  });

  it("survives a transport failure without leaking it", async () => {
    fetch.mockRejectedValue(new Error("socket hung up"));

    const result = await resendVerificationDAL("u-9");

    expect(result).toEqual({ success: false, message: "Server error" });
    expect(JSON.stringify(result)).not.toContain("socket hung up");
  });
});
