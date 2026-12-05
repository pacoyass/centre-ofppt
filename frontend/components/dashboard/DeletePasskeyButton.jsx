"use client";

import { motion } from "framer-motion";
import { Loader2, Trash2 } from "lucide-react";
import { useActionState } from "react";
import { deletePasskey } from "@/actions/auth";

export function DeletePasskeyButton({ passkeyId }) {
  const [_state, formAction, isPending] = useActionState(deletePasskey, null);

  return (
    <motion.form
      action={formAction}
      whileHover={{ scale: 1.1 }}
      whileTap={{ scale: 0.9 }}
      onSubmit={(e) => {
        if (
          !confirm(
            "Are you sure you want to delete this passkey? You will no longer be able to use it to sign in.",
          )
        ) {
          e.preventDefault();
          return;
        }
      }}
    >
      <input type="hidden" name="passkeyId" value={passkeyId} />
      <button
        type="submit"
        disabled={isPending}
        className="p-2 rounded-full bg-topos-surface hover:bg-topos-danger-soft text-topos-ink-muted hover:text-topos-danger transition-colors border border-topos-line hover:border-topos-danger/25"
        title="Delete Passkey"
      >
        {isPending ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <Trash2 className="w-4 h-4" />
        )}
      </button>
    </motion.form>
  );
}
