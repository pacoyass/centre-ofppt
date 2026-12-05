"use client";

import { useActionState } from "react";
import { setupMfaFormAction } from "@/actions/auth";

export function MfaAuthenticatorForm() {
  const [_state, formAction, isPending] = useActionState(
    setupMfaFormAction,
    null,
  );

  return (
    <form action={formAction}>
      <button
        type="submit"
        disabled={isPending}
        className="w-full py-3 text-sm font-semibold text-primary-foreground bg-primary transition-colors disabled:opacity-50"
      >
        {isPending ? "Setting up…" : "Set Up Authenticator"}
      </button>
    </form>
  );
}

export function MfaPasskeyForm({ passkeyLabel }) {
  const [_state, formAction, isPending] = useActionState(
    async (_prev, _formData) => {
      const { generatePasskeyRegistrationOptions, verifyPasskeyRegistration } =
        await import("@/actions/auth");
      const { startRegistration } = await import("@simplewebauthn/browser");
      const { toast } = await import("sonner");

      try {
        const optionsRes = await generatePasskeyRegistrationOptions();
        if (optionsRes.status !== "success" || !optionsRes.data) {
          throw new Error(
            optionsRes.message || "Failed to get registration options",
          );
        }

        const attResp = await startRegistration(optionsRes.data);

        const verifyRes = await verifyPasskeyRegistration(attResp);
        if (verifyRes.status === "success") {
          toast.success("Passkey registered for recovery!");
        } else {
          toast.error(verifyRes.message || "Verification failed");
        }
      } catch (error) {
        console.error("Passkey registration error:", error);
        if (error.name === "NotAllowedError") {
          toast.error("Registration cancelled or timed out");
        } else if (error.name === "InvalidStateError") {
          toast.error("This passkey is already registered.");
        } else {
          toast.error(error.message || "Something went wrong");
        }
      }
      return null;
    },
    null,
  );

  return (
    <form action={formAction}>
      <button
        type="submit"
        disabled={isPending}
        className="w-full py-3 text-sm font-semibold text-foreground bg-secondary border border-border hover:bg-secondary/80 transition-all disabled:opacity-50"
      >
        {isPending ? "Creating…" : passkeyLabel || "Create a Passkey"}
      </button>
    </form>
  );
}
