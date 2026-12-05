"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MoveRight,
} from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { checkPasswordBreachAction, resetPasswordAction } from "@/actions/auth";
import AuthShell from "@/components/auth/AuthShell";

const initialState = { message: "", success: false };

export default function ResetPasswordClient({ token }) {
  const [state, formAction, pending] = useActionState(
    resetPasswordAction,
    initialState,
  );
  const [showPassword, setShowPassword] = useState(false);
  const [breach, setBreach] = useState(null);

  /**
   * Advisory only: the backend asks HIBP by SHA-1 prefix and fails open, so a
   * breached password is still accepted — the user is warned, not blocked.
   */
  async function reviewPassword(event) {
    const value = event.target.value;

    if (!value || value.length < 12) {
      setBreach(null);
      return;
    }

    setBreach(await checkPasswordBreachAction(value));
  }

  const isSuccess = state?.success === true;

  return (
    <AuthShell>
      <AnimatePresence mode="wait">
        {!isSuccess ? (
          <motion.div
            key="form"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="flex flex-col items-center text-center space-y-4 mb-8">
              <div className="w-16 h-16 bg-primary/15 flex items-center justify-center mb-4">
                <Lock
                  className="w-8 h-8 text-topos-brand-text"
                  strokeWidth={1.5}
                />
              </div>
              <div className="space-y-2">
                <h1 className="text-3xl font-bold text-foreground tracking-tight">
                  New Password
                </h1>
                <p className="text-topos-ink-muted text-sm">
                  Create a new strong password for your account.
                </p>
              </div>
            </div>

            <form action={formAction} className="space-y-6">
              <input type="hidden" name="token" value={token} />

              {/* Backend rejections — a breached password, an expired token —
                    surface here; the form stays filled so the user can retry. */}
              <AnimatePresence>
                {!isSuccess && state?.message && (
                  <motion.div
                    key="error"
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    className="flex items-start gap-3 p-4 text-sm font-semibold bg-destructive/10 border border-destructive/20 text-topos-danger"
                  >
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    {state.message}
                  </motion.div>
                )}
              </AnimatePresence>

              <div>
                <label
                  htmlFor="password"
                  className="text-xs font-medium text-topos-ink-muted uppercase tracking-widest mb-2 block"
                >
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    name="password"
                    required
                    minLength={12}
                    placeholder="••••••••"
                    autoComplete="new-password"
                    onBlur={reviewPassword}
                    className="w-full rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-topos-ink placeholder:text-topos-ink-subtle transition-colors focus:border-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-topos-ink-subtle hover:text-muted-foreground transition-colors"
                    tabIndex="-1"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {breach?.isBreached && (
                  <div className="mt-3 flex items-start gap-3 bg-topos-warning-soft border border-topos-warning/25 px-4 py-3">
                    <AlertTriangle className="w-4 h-4 text-topos-warning shrink-0 mt-0.5" />
                    <p className="text-xs text-topos-ink">
                      This password has appeared in{" "}
                      {breach.breachCount
                        ? breach.breachCount.toLocaleString()
                        : "known"}{" "}
                      data breaches. It still works, but pick a different one.
                    </p>
                  </div>
                )}
              </div>

              <motion.button
                disabled={pending}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                className="w-full py-4 font-semibold text-primary-foreground bg-primary transition-colors disabled:opacity-50 flex items-center justify-center gap-3"
                transition={{ type: "spring", stiffness: 400, damping: 25 }}
              >
                {pending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Updating...
                  </>
                ) : (
                  <>
                    Save changes <MoveRight className="w-4 h-4" />
                  </>
                )}
              </motion.button>
            </form>
          </motion.div>
        ) : (
          <motion.div
            key="success"
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -10 }}
            transition={{ duration: 0.4 }}
            className="flex flex-col items-center text-center space-y-8"
          >
            <div className="w-20 h-20 bg-topos-success-soft flex items-center justify-center relative">
              <motion.div
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{
                  type: "spring",
                  stiffness: 200,
                  damping: 15,
                  delay: 0.1,
                }}
              >
                <CheckCircle2 className="w-10 h-10 text-topos-success relative z-10" />
              </motion.div>
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl font-bold text-foreground tracking-tight">
                Password Updated
              </h1>
              <p className="text-topos-ink-muted text-sm">
                Your password has been changed successfully. You can now use
                your new password to log in.
              </p>
            </div>

            <Link href="/auth/login" className="w-full">
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                className="w-full py-4 font-semibold bg-secondary border border-border text-foreground hover:bg-secondary/80 transition-all flex items-center justify-center gap-3"
              >
                Back to Login <MoveRight className="w-4 h-4" />
              </motion.button>
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </AuthShell>
  );
}
