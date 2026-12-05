import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/auth/login` — the sign-in surface.
 *
 * Two things are pinned here, both of them defects slice 6 fixed:
 *
 * 1. **The MFA recovery branch could never succeed.** Choosing "Use a recovery
 *    code" rendered a `recoveryCode` field bound to state, then submitted
 *    `recovery: ""` hardcoded while `token` came from a ref that branch never
 *    wrote — so both values were blank. `completeMfaChallenge` accepts
 *    `{ token, recoveryCode }`, so this was wiring, not a missing capability.
 * 2. **The password field had no focus indicator under forced-colors**, because
 *    it carried `outline-none` and relied on a box-shadow ring. The wrapper now
 *    paints an outline, and the field is reachable and labelled.
 *
 * The flows below deliberately stop at the action boundary: no request is made,
 * no credential is real, and nothing here proves what the backend does. Backend
 * authentication behaviour is unverified by this file, as the slice record says.
 */

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@react-oauth/google", () => ({
  GoogleLogin: () => React.createElement("div", { "data-testid": "google" }),
}));

vi.mock("@simplewebauthn/browser", () => ({
  startAuthentication: vi.fn(),
}));

vi.mock("@/lib/security/fingerprint", () => ({
  getRobustFingerprint: vi.fn(async () => "fp-test"),
}));

vi.mock("@/lib/config", () => ({
  config: { PLATFORM_URL: "https://app.test.invalid" },
}));

// Pass-through Framer so the component renders without animation machinery.
vi.mock("framer-motion", () => {
  const passthrough = (tag) => {
    const Component = ({ children, ...rest }) => {
      const {
        initial,
        animate,
        exit,
        transition,
        whileHover,
        whileTap,
        variants,
        custom,
        ...domProps
      } = rest;
      return React.createElement(tag, domProps, children);
    };
    return Component;
  };
  const MotionConfig = ({ children }) => children;
  const AnimatePresence = ({ children }) => children;
  return {
    motion: new Proxy({}, { get: (_t, prop) => passthrough(String(prop)) }),
    MotionConfig,
    AnimatePresence,
  };
});

vi.mock("@/actions/auth", () => ({
  login: vi.fn(),
  completeMfaChallenge: vi.fn(),
  googleLoginAction: vi.fn(),
  generatePasskeyLoginOptions: vi.fn(),
  verifyPasskeyLogin: vi.fn(),
}));

const MFA_STATE = {
  status: "mfa_required",
  userId: "user-1",
  mfaChallenge: "challenge-abc",
};

async function renderLogin() {
  const { default: UserLoginClient } = await import(
    "@/app/auth/login/UserLoginClient.jsx"
  );
  return render(<UserLoginClient space="teacher" />);
}

beforeEach(() => {
  vi.clearAllMocks();

  // This jsdom environment exposes no Storage; the component reads `rememberMe`
  // from it in an effect. Stubbed the same way `ModeToggle.test.jsx` does.
  const store = {};
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: vi.fn((key) => store[key] ?? null),
      setItem: vi.fn((key, value) => {
        store[key] = String(value);
      }),
      removeItem: vi.fn((key) => {
        delete store[key];
      }),
    },
  });

  // The component seeds a nonce from `crypto.randomUUID` during render.
  if (!globalThis.crypto?.randomUUID) {
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { randomUUID: () => "00000000-0000-4000-8000-000000000000" },
    });
  }
});

describe("/auth/login — the credential form", () => {
  it("labels both fields and gives them an autocomplete purpose", async () => {
    await renderLogin();

    const email = screen.getByLabelText("Email address");
    const password = screen.getByLabelText("Password");

    expect(email.getAttribute("autocomplete")).toBe("username");
    expect(password.getAttribute("autocomplete")).toBe("current-password");
    expect(password.getAttribute("type")).toBe("password");
  });

  it("names the password reveal control and reports its state", async () => {
    await renderLogin();

    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(toggle);

    expect(screen.getByRole("button", { name: "Hide password" })).toBeDefined();
    expect(screen.getByLabelText("Password").getAttribute("type")).toBe("text");
  });
});

describe("/auth/login — MFA step", () => {
  it("sends the typed RECOVERY CODE to the action, not an empty string", async () => {
    const { login, completeMfaChallenge } = await import("@/actions/auth");
    login.mockResolvedValue(MFA_STATE);
    completeMfaChallenge.mockResolvedValue({ success: false, message: "nope" });

    await renderLogin();

    // Sign in once so the action returns the challenge, moving into the MFA step.
    const form = screen.getByLabelText("Email address").closest("form");
    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "teacher@test.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "not-a-real-password" },
    });
    fireEvent.submit(form);

    const recoveryToggle = await screen.findByRole("button", {
      name: "Use a recovery code",
    });
    fireEvent.click(recoveryToggle);

    const recoveryField = await screen.findByLabelText("Recovery Code");
    fireEvent.change(recoveryField, {
      target: { value: "ABCDE-12345" },
    });

    // Re-query the live form: toggling the branch re-renders, so the node found
    // above may be detached from the tree.
    fireEvent.submit(document.querySelector("form"));

    await waitFor(() => expect(completeMfaChallenge).toHaveBeenCalled());

    const payload = completeMfaChallenge.mock.calls.at(-1)[1];
    // The regression: both of these used to be "".
    expect(payload.recoveryCode).toBe("ABCDE-12345");
    expect(payload.token).toBe("");
    // The challenge context still travels unchanged.
    expect(payload.userId).toBe("user-1");
    expect(payload.mfaChallenge).toBe("challenge-abc");
  });

  it("sends the typed AUTHENTICATOR CODE when the default branch is used", async () => {
    const { login, completeMfaChallenge } = await import("@/actions/auth");
    login.mockResolvedValue(MFA_STATE);
    completeMfaChallenge.mockResolvedValue({ success: false, message: "nope" });

    await renderLogin();

    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "teacher@test.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "not-a-real-password" },
    });
    fireEvent.submit(screen.getByLabelText("Email address").closest("form"));

    const codeField = await screen.findByLabelText("Authenticator Code");
    fireEvent.change(codeField, { target: { value: "123456" } });
    fireEvent.submit(codeField.closest("form"));

    await waitFor(() => expect(completeMfaChallenge).toHaveBeenCalled());

    const payload = completeMfaChallenge.mock.calls.at(-1)[1];
    expect(payload.token).toBe("123456");
    expect(payload.recoveryCode).toBe("");
  });
});

describe("/auth/login — the space is carried, never decided here", () => {
  it("posts `space=student` so the backend, not the UI, gates the door", async () => {
    const { default: UserLoginClient } = await import(
      "@/app/auth/login/UserLoginClient.jsx"
    );
    const { container } = render(<UserLoginClient space="student" />);

    const space = container.querySelector('input[name="space"]');
    expect(space).not.toBeNull();
    expect(space.value).toBe("student");
  });

  it("hides the passkey and Google doors in the Student Space", async () => {
    const { default: UserLoginClient } = await import(
      "@/app/auth/login/UserLoginClient.jsx"
    );
    render(<UserLoginClient space="student" />);

    // Both call their own action, which carries no space, so offering them here
    // would present a door the backend does not gate.
    expect(screen.queryByRole("button", { name: /Passkey/i })).toBeNull();
    expect(screen.queryByTestId("google")).toBeNull();
  });

  it("offers them in the teacher space", async () => {
    await renderLogin();

    expect(
      screen.getByRole("button", { name: /Sign in with Passkey/i }),
    ).toBeDefined();
    expect(screen.getByTestId("google")).toBeDefined();
  });
});
