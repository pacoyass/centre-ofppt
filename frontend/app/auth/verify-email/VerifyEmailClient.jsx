"use client";

import { motion } from "framer-motion";
import { ArrowRight, CheckCircle2, Loader2, XCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { verifyEmailAction } from "@/actions/auth";
import AuthShell from "@/components/auth/AuthShell";
import { config } from "@/lib/config";

export default function VerifyEmailClient({ token }) {
  const [status, setStatus] = useState("verifying");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let isMounted = true;
    async function verify() {
      const res = await verifyEmailAction(token);
      if (!isMounted) return;
      if (res.success) {
        setStatus("success");
        setMessage(res.message);
      } else {
        setStatus("error");
        setMessage(res.message);
      }
    }
    verify();
    return () => {
      isMounted = false;
    };
  }, [token]);

  return (
    <AuthShell className="flex flex-col items-center text-center">
      {status === "verifying" && (
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="space-y-6 flex flex-col items-center"
        >
          <div className="w-16 h-16 bg-primary/15 flex items-center justify-center">
            <Loader2 className="w-8 h-8 text-topos-brand-text animate-spin" />
          </div>
          <div className="space-y-2">
            <h1 className="text-3xl font-bold text-foreground tracking-tight">
              Verifying
            </h1>
            <p className="text-topos-ink-muted text-sm">
              Please wait while we confirm your email.
            </p>
          </div>
        </motion.div>
      )}

      {status === "success" && (
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="space-y-8 flex flex-col items-center w-full"
        >
          <div className="w-20 h-20 bg-topos-success-soft flex items-center justify-center text-topos-success">
            <CheckCircle2 className="w-10 h-10" />
          </div>
          <div className="space-y-2">
            <h1 className="text-3xl font-bold text-foreground tracking-tight">
              Verified
            </h1>
            <p className="text-topos-ink-muted text-sm">
              Your email has been successfully verified!
            </p>
          </div>
          <a href={config.PLATFORM_URL} className="w-full">
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              className="w-full py-4 font-semibold text-primary-foreground bg-primary transition-colors flex items-center justify-center gap-3"
              transition={{ type: "spring", stiffness: 400, damping: 25 }}
            >
              <span className="flex items-center gap-2">
                Continue to Dashboard <ArrowRight className="w-4 h-4" />
              </span>
            </motion.button>
          </a>
        </motion.div>
      )}

      {status === "error" && (
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="space-y-8 flex flex-col items-center w-full"
        >
          <div className="w-20 h-20 bg-topos-danger-soft flex items-center justify-center text-topos-danger">
            <XCircle className="w-10 h-10" />
          </div>
          <div className="space-y-2">
            <h1 className="text-3xl font-bold text-foreground tracking-tight">
              Verification Failed
            </h1>
            <p className="text-topos-ink-muted text-sm">{message}</p>
          </div>
          <Link href="/auth/login" className="w-full">
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              className="w-full py-4 font-semibold bg-secondary border border-border text-foreground hover:bg-secondary/80 transition-all"
            >
              Return to Login
            </motion.button>
          </Link>
        </motion.div>
      )}
    </AuthShell>
  );
}
