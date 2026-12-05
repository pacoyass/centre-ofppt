import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The public completion action, in isolation.
 *
 * The transport graph is replaced wholesale: this file is about the action's own
 * contract - which rejections happen before the network, what reaches the DAL,
 * and what the action is allowed to return.
 */
vi.mock("@/data-access/auth/dal", () => ({
  completeInvitationDAL: vi.fn(),
  verifySession: vi.fn(),
  subscribePushDAL: vi.fn(),
  unsubscribePushDAL: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  createSession: vi.fn(),
  deleteSession: vi.fn(),
  refreshAccessOnly: vi.fn(),
  verifyAccessToken: vi.fn(),
}));

vi.mock("@/lib/actions", () => ({ getCsrfConfig: vi.fn() }));

// `backendFetch` signs the client identity around every API call. The transport
// graph is replaced wholesale in this file, so it contributes no headers.
vi.mock("@/lib/security/client-identity", () => ({
  clientIdentityHeaders: vi.fn(async () => ({})),
}));

vi.mock("@/lib/auth/roles", () => ({ getPostLoginUrl: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("next/headers", () => ({
  cookies: vi.fn(),
  headers: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

import { completeInvitationAction } from "@/actions/auth";
import { completeInvitationDAL } from "@/data-access/auth/dal";

const formDataOf = (fields) => {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    formData.set(key, value);
  }
  return formData;
};

const validForm = (overrides = {}) =>
  formDataOf({
    token: "a".repeat(64),
    password: "Str0ng-Passphrase!23",
    passwordConfirmation: "Str0ng-Passphrase!23",
    ...overrides,
  });

beforeEach(() => {
  vi.clearAllMocks();
  completeInvitationDAL.mockResolvedValue({
    data: { roleName: "USER" },
    message: "Your account has been created with the 'USER' role.",
  });
});

describe("completeInvitationAction", () => {
  it("refuses a missing token without touching the transport", async () => {
    const result = await completeInvitationAction(
      {},
      formDataOf({ password: "x", passwordConfirmation: "x" }),
    );

    expect(result).toEqual({
      success: false,
      message: "This invitation link is incomplete.",
    });
    expect(completeInvitationDAL).not.toHaveBeenCalled();
  });

  it("refuses an empty password without touching the transport", async () => {
    const result = await completeInvitationAction(
      {},
      formDataOf({ token: "tok", password: "", passwordConfirmation: "" }),
    );

    expect(result.success).toBe(false);
    expect(completeInvitationDAL).not.toHaveBeenCalled();
  });

  it("refuses mismatched passwords before any request", async () => {
    const result = await completeInvitationAction(
      {},
      validForm({ passwordConfirmation: "Something-Else!23" }),
    );

    expect(result).toEqual({
      success: false,
      message: "The two passwords do not match.",
    });
    // The mismatch must never reach the backend: the invitation is single use,
    // and a typo should not spend it.
    expect(completeInvitationDAL).not.toHaveBeenCalled();
  });

  it("forwards only the token and the password", async () => {
    await completeInvitationAction({}, validForm());

    expect(completeInvitationDAL).toHaveBeenCalledWith({
      token: "a".repeat(64),
      password: "Str0ng-Passphrase!23",
    });
  });

  it("reports success with the role name and the backend message", async () => {
    const result = await completeInvitationAction({}, validForm());

    expect(result).toEqual({
      success: true,
      message: "Your account has been created with the 'USER' role.",
      roleName: "USER",
    });
  });

  it("surfaces a backend refusal as the invitee-facing message", async () => {
    completeInvitationDAL.mockResolvedValue({
      error: "An account already exists for this email address.",
      status: 409,
    });

    const result = await completeInvitationAction({}, validForm());

    expect(result).toEqual({
      success: false,
      message: "An account already exists for this email address.",
    });
  });

  it("rewrites a transport failure into a readable message", async () => {
    completeInvitationDAL.mockResolvedValue({ error: "network" });

    const result = await completeInvitationAction({}, validForm());

    expect(result).toEqual({
      success: false,
      message: "Identity server unreachable. Please try again.",
    });
  });

  it("never returns the token, the digest or the address", async () => {
    completeInvitationDAL.mockResolvedValue({
      data: { roleName: "USER" },
      message: "ok",
    });

    const result = await completeInvitationAction({}, validForm());
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("a".repeat(64));
    expect(serialized).not.toContain("Str0ng-Passphrase!23");
    expect(Object.keys(result).sort()).toEqual([
      "message",
      "roleName",
      "success",
    ]);
  });
});
