"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  Loader2,
  Lock,
  MoveRight,
} from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import {
  checkPasswordBreachAction,
  studentLoginAction,
  studentSetupAction,
} from "@/actions/auth";
import AuthShell from "@/components/auth/AuthShell";

const initialLoginState = { success: false, message: "" };
const initialSetupState = { success: false, message: "" };

/**
 * Mirrors the backend's OWASP `passwordSchema` for live feedback only. The
 * control is the server: this list can drift, the shared schema cannot.
 */
const PASSWORD_RULES = [
  {
    key: "length",
    label: "12 characters or more",
    test: (v) => v.length >= 12,
  },
  { key: "upper", label: "One uppercase letter", test: (v) => /[A-Z]/.test(v) },
  { key: "lower", label: "One lowercase letter", test: (v) => /[a-z]/.test(v) },
  { key: "digit", label: "One digit", test: (v) => /[0-9]/.test(v) },
  {
    key: "special",
    label: "One special character",
    test: (v) => /[@$!%*?&#^()_\-+=[\]{}|\\:";'<>,./~`]/.test(v),
  },
];

function Shell({ children }) {
  // Delegates to the shared frame. The first-login flow keeps its slightly
  // wider column because its identifier field is a student number with a hint.
  return <AuthShell widthClassName="max-w-md">{children}</AuthShell>;
}

function ErrorBanner({ message }) {
  if (!message) return null;

  return (
    <div className="flex items-start gap-3 bg-destructive/10 border border-destructive/25 px-4 py-3">
      <AlertTriangle className="w-4 h-4 text-topos-danger shrink-0 mt-0.5" />
      <p className="text-sm font-medium text-topos-danger">{message}</p>
    </div>
  );
}

/**
 * The student entry point: sign in with the temporary credential, then complete
 * the mandatory setup on the same screen.
 *
 * `lead` is rendered above the panel, inside the same column. `/auth/login`
 * passes its Student/Teacher space switch through it so both entry routes share
 * this one implementation — the alternative was a second copy of this flow on
 * the login page, which is exactly the duplication the shared `AuthShell`
 * docblock warns about.
 *
 * Both steps live in one component on purpose. The setup token is a
 * single-purpose credential: putting it in a URL would leak it through history,
 * referrers and server logs, and putting it in storage would leave it at rest in
 * the browser. Here it exists only in this component's state, so a reload simply
 * restarts the flow — a cheap price for not persisting a credential.
 *
 * The temporary password is never stored either: it is sent once, and from the
 * setup step onward only the setup token is needed.
 */
export default function StudentAccessClient({ lead = null }) {
  const [step, setStep] = useState("credentials");
  const [setupToken, setSetupToken] = useState(null);
  const [accountNumber, setAccountNumber] = useState("");
  const [requiresEmail, setRequiresEmail] = useState(false);

  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [breach, setBreach] = useState(null);

  const [loginState, loginAction, loginPending] = useActionState(
    studentLoginAction,
    initialLoginState,
  );
  const [setupState, setupAction, setupPending] = useActionState(
    studentSetupAction,
    initialSetupState,
  );

  useEffect(() => {
    if (!loginState?.success || !loginState.setupToken) return;

    setSetupToken(loginState.setupToken);
    setAccountNumber(loginState.studentNumber || "");
    setRequiresEmail(loginState.requiresEmail === true);
    setStep("setup");
  }, [loginState]);

  useEffect(() => {
    if (setupState?.success) setStep("done");
  }, [setupState]);

  const rules = PASSWORD_RULES.map((rule) => ({
    ...rule,
    passed: rule.test(password),
  }));
  const passwordIsValid = rules.every((rule) => rule.passed);
  const mismatch = confirmation.length > 0 && confirmation !== password;

  /**
   * Advisory only: the backend asks HIBP by hash prefix and fails open, so this
   * can never block a password change — it only tells the student to pick
   * something better.
   */
  async function reviewPassword() {
    if (password.length < 12) {
      setBreach(null);
      return;
    }
    setBreach(await checkPasswordBreachAction(password));
  }

  return (
    <Shell>
      {lead ? <div className="mb-6">{lead}</div> : null}
      <AnimatePresence mode="wait">
        {step === "credentials" && (
          <motion.div
            key="credentials"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="flex flex-col items-center text-center space-y-4 mb-8">
              <div className="w-16 h-16 bg-primary/15 flex items-center justify-center mb-4">
                <GraduationCap
                  className="w-8 h-8 text-topos-brand-text"
                  strokeWidth={1.5}
                />
              </div>
              <div className="space-y-2">
                <h1 className="text-3xl font-bold text-foreground tracking-tight">
                  Student sign-in
                </h1>
                <p className="text-topos-ink-muted text-sm">
                  Use the student number and temporary password you were given.
                </p>
              </div>
            </div>

            <form action={loginAction} className="space-y-6">
              <ErrorBanner message={loginState?.message} />

              <div>
                <label
                  htmlFor="studentNumber"
                  className="text-xs font-medium text-topos-ink-muted uppercase tracking-widest mb-2 block"
                >
                  Student number
                </label>
                <input
                  id="studentNumber"
                  name="studentNumber"
                  required
                  maxLength={32}
                  autoComplete="username"
                  autoCapitalize="characters"
                  placeholder="e.g. 2026-00123"
                  className="w-full rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-topos-ink placeholder:text-topos-ink-subtle transition-colors focus:border-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                />
              </div>

              <div>
                <label
                  htmlFor="temporaryPassword"
                  className="text-xs font-medium text-topos-ink-muted uppercase tracking-widest mb-2 block"
                >
                  Temporary password
                </label>
                <input
                  id="temporaryPassword"
                  name="temporaryPassword"
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="••••••••"
                  className="w-full rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-topos-ink placeholder:text-topos-ink-subtle transition-colors focus:border-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                />
              </div>

              <motion.button
                disabled={loginPending}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                className="w-full py-4 font-semibold text-primary-foreground bg-primary transition-colors disabled:opacity-50 flex items-center justify-center gap-3"
                transition={{ type: "spring", stiffness: 400, damping: 25 }}
              >
                {loginPending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Checking...
                  </>
                ) : (
                  <>
                    Continue <MoveRight className="w-4 h-4" />
                  </>
                )}
              </motion.button>
            </form>

            <p className="mt-8 text-center text-sm text-topos-ink-muted">
              Already finished setting up?{" "}
              <Link
                href="/auth/login"
                className="text-topos-brand-text hover:text-topos-brand-text/80 transition-colors"
              >
                Sign in with your email
              </Link>
            </p>
          </motion.div>
        )}

        {step === "setup" && (
          <motion.div
            key="setup"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -15 }}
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
                  Set up your account
                </h1>
                <p className="text-topos-ink-muted text-sm">
                  {accountNumber
                    ? `Student ${accountNumber} — choose your permanent password.`
                    : "Choose your permanent password."}
                </p>
              </div>
            </div>

            <form action={setupAction} className="space-y-6">
              <input type="hidden" name="setupToken" value={setupToken || ""} />

              <ErrorBanner message={setupState?.message} />

              {requiresEmail && (
                <div>
                  <label
                    htmlFor="email"
                    className="text-xs font-medium text-topos-ink-muted uppercase tracking-widest mb-2 block"
                  >
                    Email address
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="you@example.com"
                    className="w-full rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-topos-ink placeholder:text-topos-ink-subtle transition-colors focus:border-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                  />
                  <p className="mt-2 text-xs text-topos-ink-muted">
                    You will sign in with this address from now on.
                  </p>
                </div>
              )}

              <div>
                <label
                  htmlFor="password"
                  className="text-xs font-medium text-topos-ink-muted uppercase tracking-widest mb-2 block"
                >
                  New password
                </label>
                <div className="relative">
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    required
                    minLength={12}
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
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

                <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5">
                  {rules.map((rule) => (
                    <li
                      key={rule.key}
                      className={`flex items-center gap-1.5 text-xs transition-colors ${
                        rule.passed
                          ? "text-topos-success"
                          : "text-topos-ink-muted"
                      }`}
                    >
                      <Check className="w-3 h-3 shrink-0" />
                      {rule.label}
                    </li>
                  ))}
                </ul>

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

              <div>
                <label
                  htmlFor="passwordConfirmation"
                  className="text-xs font-medium text-topos-ink-muted uppercase tracking-widest mb-2 block"
                >
                  Confirm password
                </label>
                <input
                  id="passwordConfirmation"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  className="w-full rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3 text-topos-ink placeholder:text-topos-ink-subtle transition-colors focus:border-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                />
                {mismatch && (
                  <p className="mt-2 text-xs font-medium text-topos-danger">
                    Both passwords must match.
                  </p>
                )}
              </div>

              <motion.button
                disabled={
                  setupPending || !passwordIsValid || mismatch || !confirmation
                }
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                className="w-full py-4 font-semibold text-primary-foreground bg-primary transition-colors disabled:opacity-50 flex items-center justify-center gap-3"
                transition={{ type: "spring", stiffness: 400, damping: 25 }}
              >
                {setupPending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    Complete setup <MoveRight className="w-4 h-4" />
                  </>
                )}
              </motion.button>
            </form>
          </motion.div>
        )}

        {step === "done" && (
          <motion.div
            key="done"
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.4 }}
            className="flex flex-col items-center text-center space-y-8"
          >
            <div className="w-20 h-20 bg-topos-success-soft flex items-center justify-center">
              <CheckCircle2 className="w-10 h-10 text-topos-success" />
            </div>

            <div className="space-y-3">
              <h1 className="text-3xl font-bold text-foreground tracking-tight">
                You are all set
              </h1>
              <p className="text-topos-ink-muted text-sm">
                {setupState?.message ||
                  "Setup complete. Sign in with your email address and new password."}
              </p>
            </div>

            <Link href="/auth/login" className="w-full">
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                className="w-full py-4 font-semibold bg-secondary border border-border text-foreground hover:bg-secondary/80 transition-all flex items-center justify-center gap-3"
              >
                Go to sign in <MoveRight className="w-4 h-4" />
              </motion.button>
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </Shell>
  );
}
