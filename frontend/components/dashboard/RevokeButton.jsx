"use client";

import { motion } from "framer-motion";
import { Loader2, LogOut } from "lucide-react";
import { useActionState } from "react";
import { toast } from "sonner";
import { revokeDevice } from "@/actions/auth";

export function RevokeButton({ deviceId, isCurrent }) {
  const [_state, formAction, isPending] = useActionState(revokeDevice, null);

  return (
    <motion.form
      action={formAction}
      whileHover={{ scale: isCurrent ? 1 : 1.05 }}
      whileTap={{ scale: isCurrent ? 1 : 0.95 }}
      onSubmit={(e) => {
        if (isCurrent) {
          e.preventDefault();
          toast.error(
            "You cannot revoke your current session here. Use logout instead.",
          );
          return;
        }
        if (
          !confirm(
            "Are you sure you want to revoke this session? The device will be logged out immediately.",
          )
        ) {
          e.preventDefault();
          return;
        }
      }}
    >
      <input type="hidden" name="deviceId" value={deviceId} />
      <button
        type="submit"
        disabled={isPending || isCurrent}
        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg transition-all duration-200 ${
          isCurrent
            ? "bg-topos-surface text-topos-ink-subtle cursor-not-allowed"
            : "bg-topos-danger-soft hover:bg-topos-danger/20 text-topos-ink border border-topos-danger/25"
        }`}
      >
        {isPending ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <LogOut className="w-4 h-4" />
        )}
        <span className="text-xs font-medium">
          {isCurrent ? "Current" : "Revoke"}
        </span>
      </button>
    </motion.form>
  );
}
