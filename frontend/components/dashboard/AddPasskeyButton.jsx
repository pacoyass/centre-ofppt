"use client";

import { startRegistration } from "@simplewebauthn/browser";
import { motion } from "framer-motion";
import { Fingerprint, Loader2 } from "lucide-react";
import { useActionState } from "react";
import { toast } from "sonner";
import {
  generatePasskeyRegistrationOptions,
  verifyPasskeyRegistration,
} from "@/actions/auth";

export function AddPasskeyButton() {
  const [_state, formAction, isPending] = useActionState(
    async (_prev, _formData) => {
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
          toast.success("Passkey registered successfully!");
        } else {
          toast.error(verifyRes.message || "Verification failed");
        }
      } catch (error) {
        console.error(error);
        if (error.name === "NotAllowedError") {
          toast.error("Registration cancelled or timed out");
        } else if (error.name === "InvalidStateError") {
          toast.error("This device/key is already registered.");
        } else {
          toast.error(
            error.message || "Something went wrong during registration",
          );
        }
      }
      return null;
    },
    null,
  );

  return (
    <motion.form
      action={formAction}
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
    >
      <button
        type="submit"
        disabled={isPending}
        className="flex items-center gap-2 px-4 py-2 bg-topos-brand hover:bg-topos-brand/85 text-topos-on-brand rounded-xl transition-all shadow-topos-2 font-medium text-sm border border-topos-brand-strong/25"
      >
        {isPending ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <Fingerprint className="w-4 h-4" />
        )}
        <span>Add Passkey</span>
      </button>
    </motion.form>
  );
}
