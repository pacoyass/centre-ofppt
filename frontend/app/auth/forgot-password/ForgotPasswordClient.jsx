"use client";

import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, Loader2, Mail, MoveLeft } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { forgotPasswordAction } from "@/actions/auth";
import AuthShell from "@/components/auth/AuthShell";

const initialState = { message: "", success: false };

export default function ForgotPasswordClient() {
  const [state, formAction, pending] = useActionState(
    forgotPasswordAction,
    initialState,
  );
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (state?.message) {
      if (state.success) {
        if (cooldown === 0) setCooldown(60);
      }
    }
  }, [state, cooldown]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((prev) => prev - 1), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const isDisabled = pending || cooldown > 0;

  return (
    <AuthShell>
      <AnimatePresence mode="wait">
        {cooldown > 0 ? (
          <motion.div
            key="success"
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 1.05, y: -10 }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col items-center text-center py-10"
          >
            <div className="w-20 h-20 bg-primary/15 flex items-center justify-center mb-8 relative">
              <div
                className="absolute inset-0 bg-primary/10 animate-ping"
                style={{ animationDuration: "3s" }}
              />
              <CheckCircle2
                className="w-10 h-10 text-topos-brand-text relative z-10"
                strokeWidth={1.5}
              />
            </div>

            <h1 className="text-3xl font-bold text-foreground tracking-tight mb-4">
              Check Inbox
            </h1>
            <p className="text-topos-ink-muted text-sm leading-relaxed mb-10">
              We&apos;ve sent a password reset link to your email. Please click
              the link to securely reset your password.
            </p>

            <div className="w-full space-y-4">
              <Link
                href="/auth/login"
                className="w-full py-4 bg-secondary border border-border hover:bg-secondary/80 text-foreground font-semibold transition-all flex items-center justify-center gap-2 group"
              >
                <MoveLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
                Back to login
              </Link>
              <p className="text-topos-ink-muted text-xs font-bold uppercase tracking-widest pt-4">
                Resend in {cooldown}s
              </p>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="form"
            initial={{ opacity: 0, scale: 0.95, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 1.05, y: 10 }}
            transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          >
            <Link
              href="/auth/login"
              className="inline-flex items-center gap-2 text-topos-ink-muted hover:text-foreground transition-colors mb-8 text-sm font-medium tracking-wide group"
            >
              <MoveLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" />
              Back to login
            </Link>

            <div className="space-y-2 mb-8">
              <h1 className="text-3xl font-bold text-foreground tracking-tight">
                Recover Account
              </h1>
              <p className="text-topos-ink-muted text-sm">
                Enter your email to receive a password reset link.
              </p>
            </div>

            <form action={formAction} className="space-y-6">
              <div className="relative">
                <label
                  htmlFor="email"
                  className="text-xs font-medium text-topos-ink-muted uppercase tracking-widest mb-2 block"
                >
                  Email Address
                </label>
                <div className="relative">
                  <input
                    id="email"
                    type="email"
                    name="email"
                    required
                    disabled={isDisabled}
                    placeholder="you@example.com"
                    className="w-full rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-topos-ink placeholder:text-topos-ink-subtle transition-colors focus:border-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus disabled:opacity-50"
                  />
                  <Mail className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-topos-ink-subtle peer-focus:text-topos-brand-text" />
                </div>
              </div>

              <motion.button
                type="submit"
                disabled={isDisabled}
                whileHover={isDisabled ? {} : { scale: 1.02 }}
                whileTap={isDisabled ? {} : { scale: 0.98 }}
                className="w-full py-4 font-semibold text-primary-foreground bg-primary transition-colors disabled:opacity-50 flex items-center justify-center gap-3"
                transition={{ type: "spring", stiffness: 400, damping: 25 }}
              >
                {pending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Sending...
                  </>
                ) : (
                  "Send Reset Link"
                )}
              </motion.button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </AuthShell>
  );
}
