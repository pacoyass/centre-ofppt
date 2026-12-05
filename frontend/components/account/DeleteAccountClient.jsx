"use client";

import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, Eye, EyeOff, Loader2, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";
import { deleteAccount } from "@/actions/auth";

export default function DeleteAccountClient() {
  const [state, action, isPending] = useActionState(deleteAccount, undefined);
  const [confirmText, setConfirmText] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);

  if (state?.success && state?.redirectUrl) {
    window.location.href = state.redirectUrl;
    return null;
  }

  const isConfirmed = confirmText === "DELETE" && password.length > 0;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h2 className="text-base font-semibold text-topos-danger">
          Danger zone
        </h2>
        <p className="text-sm/relaxed text-topos-ink-muted">
          This action is <strong>irreversible</strong>. All your data —
          including profile, sessions, and activity logs — will be permanently
          deleted.
        </p>
      </div>

      {/* The type-to-confirm input sits outside the form and is NOT submitted:
          no `confirmText` field reaches the action, so this is a client-side
          guard and the password below is the real check. Preserved as-is —
          making it server-enforced would change the action contract. */}
      <div className="space-y-1">
        <label
          htmlFor="deleteConfirm"
          className="text-[11px] font-medium tracking-[0.14em] text-topos-ink-muted uppercase"
        >
          Type <span className="font-mono text-topos-danger">DELETE</span> to
          confirm
        </label>
        <input
          id="deleteConfirm"
          type="text"
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          placeholder="Type DELETE to confirm"
          autoComplete="off"
          spellCheck={false}
          className="w-full rounded-topos-2 border border-topos-danger/40 bg-topos-surface-sunken px-4 py-3 font-mono text-sm text-topos-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
        />
      </div>

      <form action={action} className="space-y-3">
        <div className="relative">
          <input
            type={showPw ? "text" : "password"}
            name="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            placeholder="Enter your password"
            autoComplete="current-password"
            aria-label="Your password, to confirm the deletion"
            className="w-full rounded-topos-2 border border-topos-danger/40 bg-topos-surface-sunken px-4 py-3 pr-12 text-sm text-topos-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
          />
          <button
            type="button"
            onClick={() => setShowPw(!showPw)}
            aria-label={showPw ? "Hide password" : "Show password"}
            aria-pressed={showPw}
            className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-topos-1 text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
          >
            {showPw ? (
              <EyeOff aria-hidden="true" size={16} />
            ) : (
              <Eye aria-hidden="true" size={16} />
            )}
          </button>
        </div>

        <AnimatePresence>
          {state?.message ? (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              role="alert"
              className="flex items-center gap-3 rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft p-4 text-sm font-semibold text-topos-ink"
            >
              <AlertCircle aria-hidden="true" size={16} className="shrink-0" />
              {state.message}
            </motion.div>
          ) : null}
        </AnimatePresence>

        <button
          type="submit"
          disabled={isPending || !isConfirmed}
          className="flex w-full items-center justify-center gap-3 rounded-topos-2 bg-topos-danger px-4 py-3 text-sm font-semibold text-topos-on-brand transition-colors hover:bg-topos-danger/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus disabled:opacity-40"
        >
          {isPending ? (
            <>
              <Loader2
                aria-hidden="true"
                size={18}
                className="animate-spin motion-reduce:animate-none"
              />
              Deleting account…
            </>
          ) : (
            <>
              <Trash2 aria-hidden="true" size={18} />
              Permanently delete my account
            </>
          )}
        </button>
      </form>
    </div>
  );
}
