import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The two reminder server actions.
 *
 * These are thin on purpose: they parse one field, run the CSRF preflight the
 * other superadmin mutations run, and delegate. What is worth pinning is what
 * they deliberately do NOT do.
 *
 * - **No `revalidatePath`.** A queued reminder changes nothing on the page. The
 *   Verified column must keep showing the database's answer, and revalidating
 *   would suggest the click had already taken effect. Every other mutation in
 *   this file returns state plus a revalidation; these two return state alone.
 * - **No backend call.** The fetch lives in the DAL, which is also where the
 *   session is re-verified, because an action is independently reachable.
 * - **No CSRF bypass.** An action that skipped the preflight would be a way to
 *   reach the endpoint without the token the page's forms carry.
 */
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/actions", () => ({ getCsrfConfig: vi.fn() }));

const CALLS = vi.hoisted(() => ({
  resend: vi.fn(),
  remind: vi.fn(),
  toggleStatus: vi.fn(),
}));

vi.mock("@/data-access/superadmin/dal", () => ({
  resendVerificationDAL: CALLS.resend,
  sendMfaReminderDAL: CALLS.remind,
  toggleUserStatusDAL: CALLS.toggleStatus,
}));

const { revalidatePath } = await import("next/cache");
const { getCsrfConfig } = await import("@/lib/actions");
const { resendVerificationAction, sendMfaReminderAction } = await import(
  "@/actions/superadmin"
);

/** A `FormData` carrying just the user id, as the row's form sends it. */
const form = (userId = "u-9") => {
  const data = new FormData();
  if (userId !== null) data.set("userId", userId);
  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  getCsrfConfig.mockResolvedValue({
    csrfToken: "csrf",
    cookieHeader: "csrf=1",
  });
  CALLS.resend.mockResolvedValue({
    success: true,
    message: "Verification email queued for delivery.",
  });
  CALLS.remind.mockResolvedValue({
    success: true,
    message: "Two-factor reminder queued for delivery.",
  });
});

describe("the reminder actions delegate to the DAL", () => {
  it("passes the user id to the verification transport", async () => {
    const result = await resendVerificationAction(null, form("u-9"));

    expect(CALLS.resend).toHaveBeenCalledWith("u-9");
    expect(result).toEqual({
      success: true,
      message: "Verification email queued for delivery.",
    });
  });

  it("passes the user id to the two-factor transport", async () => {
    const result = await sendMfaReminderAction(null, form("u-9"));

    expect(CALLS.remind).toHaveBeenCalledWith("u-9");
    expect(result.success).toBe(true);
  });

  it("runs the CSRF preflight before the transport", async () => {
    await resendVerificationAction(null, form());

    expect(getCsrfConfig).toHaveBeenCalled();
    // Order matters: a token that could not be read must stop the call.
    expect(getCsrfConfig.mock.invocationCallOrder[0]).toBeLessThan(
      CALLS.resend.mock.invocationCallOrder[0],
    );
  });

  it("returns the CSRF failure without calling the transport", async () => {
    getCsrfConfig.mockResolvedValue({ message: "Session expired" });

    const result = await resendVerificationAction(null, form());

    expect(result).toEqual({ message: "Session expired" });
    expect(CALLS.resend).not.toHaveBeenCalled();
  });

  it("refuses a missing user id before the preflight", async () => {
    const result = await sendMfaReminderAction(null, form(null));

    expect(result).toEqual({ success: false, message: "Missing user ID" });
    expect(getCsrfConfig).not.toHaveBeenCalled();
    expect(CALLS.remind).not.toHaveBeenCalled();
  });
});

describe("the reminder actions do not revalidate", () => {
  it("leaves the page cache alone on success", async () => {
    await resendVerificationAction(null, form());
    await sendMfaReminderAction(null, form());

    // A queued reminder verifies nothing and enables nothing, so there is no
    // rendered value it could have changed. Revalidating would re-render the
    // Verified column as though the click had taken effect.
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("leaves the page cache alone on refusal too", async () => {
    CALLS.resend.mockResolvedValue({
      success: false,
      status: 429,
      message: "Already reminded in the last 24 hours.",
    });

    await resendVerificationAction(null, form());

    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("still revalidates on a mutation that does change the page", async () => {
    // The control: the file's other actions keep their revalidation, so this
    // suite cannot pass by `revalidatePath` having been broken everywhere.
    CALLS.toggleStatus.mockResolvedValue({ success: true, message: "ok" });

    const { toggleUserStatusAction } = await import("@/actions/superadmin");
    const data = new FormData();
    data.set("userId", "u-9");
    data.set("isActive", "false");
    await toggleUserStatusAction(null, data);

    expect(revalidatePath).toHaveBeenCalledWith("/superadmin/users");
  });
});

describe("the reminder actions surface the backend's refusal", () => {
  it.each([
    [409, "That email address is already verified"],
    [429, "Already reminded in the last 24 hours"],
    [503, "Notifications are temporarily unavailable"],
  ])("returns the %i message unchanged", async (status, message) => {
    CALLS.resend.mockResolvedValue({ success: false, status, message });

    const result = await resendVerificationAction(null, form());

    expect(result).toEqual({ success: false, status, message });
  });
});
