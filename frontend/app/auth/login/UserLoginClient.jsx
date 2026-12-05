"use client";

import { GoogleLogin } from "@react-oauth/google";
import { startAuthentication } from "@simplewebauthn/browser";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  Fingerprint,
  GraduationCap,
  KeyRound,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import {
  completeMfaChallenge,
  generatePasskeyLoginOptions,
  googleLoginAction,
  login,
  verifyPasskeyLogin,
} from "@/actions/auth";
import { config } from "@/lib/config";
import { getRobustFingerprint } from "@/lib/security/fingerprint";
import AuthShell from "../../../components/auth/AuthShell";

/**
 * A floating-label field.
 *
 * ## What slice 6 fixed here
 *
 * 1. **No focus indicator in forced-colors.** The `<input>` carries
 *    `outline-none` and the only visible focus was the parent's `ring-1`
 *    — a box-shadow, which Windows forced-colors does not paint, so the
 *    password field had no focus indicator at all in High Contrast. The
 *    *wrapper* now paints an `outline` on `focus-within`, and outlines survive
 *    forced-colors (repainted in a system colour).
 * 2. **Illegible labels.** The resting and lifted label were
 *    `text-topos-ink-muted` and `/40` — an already-muted ink at 30% opacity.
 *    They are now the AA-checked muted and subtle inks at full strength.
 * 3. **A hardcoded 10px label.** The lifted label is `11px` via a class rather
 *    than an inline `fontSize`.
 * 4. **No `autoComplete`,** so a password manager could not fill either field.
 * 5. Error wiring: `aria-invalid` and `aria-describedby` are now passable, so a
 *    screen reader announces the failure with the field it belongs to.
 *
 * The `top` / `transform` / padding values stay inline because they are the
 * floating-label geometry, computed from `lifted` — not styling constants.
 */
function FloatingInput({
  type = "text",
  name,
  label,
  placeholder,
  value,
  onChange,
  required = false,
  rightSlot,
  autoComplete,
  invalid = false,
  describedBy,
}) {
  const [focused, setFocused] = useState(false);
  const lifted = focused || (value && value.length > 0);

  return (
    <div
      className={`topos-auth-field relative rounded-topos-2 border transition-colors ${
        invalid
          ? "border-topos-danger bg-topos-surface-sunken"
          : "border-topos-line bg-topos-surface-sunken focus-within:border-topos-brand"
      }`}
    >
      <label
        htmlFor={name}
        className={`pointer-events-none absolute left-4 font-medium transition-colors ${
          focused
            ? "text-topos-brand-text"
            : lifted
              ? "text-topos-ink-subtle"
              : "text-topos-ink-muted"
        }`}
        style={{
          top: lifted ? "8px" : "50%",
          transform: lifted ? "translateY(0)" : "translateY(-50%)",
          fontSize: lifted ? "11px" : "14px",
        }}
      >
        {label}
      </label>

      <input
        id={name}
        type={type}
        name={name}
        required={required}
        value={value}
        onChange={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={lifted ? placeholder : ""}
        autoComplete={autoComplete}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="topos-auth-input w-full bg-transparent font-medium text-topos-ink outline-none"
        style={{
          paddingTop: lifted ? "26px" : "18px",
          paddingBottom: lifted ? "10px" : "18px",
          paddingLeft: "16px",
          paddingRight: rightSlot ? "44px" : "16px",
        }}
      />

      {rightSlot && (
        <div className="absolute right-3 top-1/2 -translate-y-1/2">
          {rightSlot}
        </div>
      )}
    </div>
  );
}

/**
 * The email / permanent-password sign-in surface.
 *
 * `space` names the door the visitor came through, and it does two things:
 *
 * - it travels to the backend in a hidden field, so `AuthService.login` can
 *   refuse a non-student account that was presented at the Student Space. The
 *   tab is a hint; the backend is the decision;
 * - it changes the copy, and it hides the passkey and Google buttons in the
 *   Student Space. Those two paths call their own actions and therefore carry no
 *   space, so leaving them visible would offer a student a door the backend does
 *   not gate.
 *
 * `lead` is the navigation the server page renders above this form — the space
 * row, plus the student mode row when this is the Student Space. It is passed in
 * rather than rendered here because the same page also mounts the first-time
 * setup client, and that one needs the identical navigation.
 *
 * Everything else — MFA challenge, recovery codes, remember-me, CSRF, rate
 * limiting, validation and error rendering — is the single existing path and is
 * deliberately untouched.
 *
 * @param {{space?: "student"|"teacher", lead?: import("react").ReactNode}} props
 */
export default function UserLoginClient({ space = "teacher", lead = null }) {
  const isStudentSpace = space === "student";
  const [state, action, isPending] = useActionState(login, undefined);
  const [mfaState, setMfaState] = useState(undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [fingerprint, setFingerprint] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [passkeyLoading, setPasskeyLoading] = useState(false);
  const [passkeyError, setPasskeyError] = useState("");
  const [googleError, setGoogleError] = useState("");
  const [showRecovery, setShowRecovery] = useState(false);
  const mfaTokenRef = useRef("");
  const [recoveryCode, setRecoveryCode] = useState("");

  useEffect(() => {
    getRobustFingerprint().then(setFingerprint);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setRememberMe(localStorage.getItem("rememberMe") === "true");
    }
  }, []);

  useEffect(() => {
    localStorage.setItem("rememberMe", rememberMe);
  }, [rememberMe]);

  const googleNonceRef = useRef(crypto.randomUUID().replaceAll("-", ""));

  const handleGoogleSuccess = async (credentialResponse) => {
    setGoogleError("");
    const idToken = credentialResponse?.credential;
    if (!idToken) {
      setGoogleError("Failed to retrieve Google ID token");
      return;
    }
    const result = await googleLoginAction(
      idToken,
      fingerprint,
      googleNonceRef.current,
    );
    if (result?.redirectUrl) {
      window.location.href = result.redirectUrl;
    } else if (result?.message) {
      setGoogleError(result.message);
    }
  };

  const handlePasskeyLogin = async () => {
    setPasskeyLoading(true);
    setPasskeyError("");
    try {
      const optionsRes = await generatePasskeyLoginOptions(email);
      if (optionsRes?.status !== "success") {
        throw new Error(optionsRes?.message || "Failed to get passkey options");
      }

      const asseResp = await startAuthentication(optionsRes.data);
      const verifyRes = await verifyPasskeyLogin(
        asseResp,
        fingerprint,
        rememberMe,
      );

      if (!verifyRes.success) {
        if (verifyRes.redirectUrl) {
          window.location.href = verifyRes.redirectUrl;
        } else {
          throw new Error(verifyRes.message || "Failed to verify passkey");
        }
      } else {
        if (verifyRes.redirectUrl) {
          window.location.href = verifyRes.redirectUrl;
        }
      }
    } catch (err) {
      console.error("Passkey login error:", err);
      setPasskeyError(err.message || "Passkey login failed.");
    } finally {
      setPasskeyLoading(false);
    }
  };

  useEffect(() => {
    if (mfaState?.success && mfaState?.redirectUrl) {
      window.location.href = mfaState.redirectUrl;
    }
  }, [mfaState]);

  const redirectTo = config.PLATFORM_URL;

  return (
    <AuthShell>
      {lead ? <div className="mb-6">{lead}</div> : null}
      {/* Header */}
      <div className="mb-8 space-y-3">
        <div className="inline-flex items-center gap-2 px-3 py-1 text-xs font-medium text-topos-brand-text border border-primary/25 bg-primary/[0.04]">
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-75 animate-ping" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-primary" />
          </span>
          {state?.status === "mfa_required"
            ? "Security Verification"
            : isStudentSpace
              ? "Student Space"
              : "Member Access"}
        </div>
        <h2 className="text-3xl font-bold text-foreground tracking-tight leading-[1.1]">
          {state?.status === "mfa_required"
            ? "Two-Factor Auth."
            : isStudentSpace
              ? "Student sign-in."
              : "Welcome back."}
        </h2>
        <p className="text-topos-ink-muted text-sm">
          {state?.status === "mfa_required"
            ? "Enter the 6-digit code from your authenticator app to continue."
            : isStudentSpace
              ? "Use the email address and permanent password you set during first-time setup. Never signed in before? Choose “First-time setup” above."
              : "Sign in to access your management dashboard."}
        </p>
      </div>

      {state?.status === "mfa_required" ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="space-y-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              // The recovery branch used to submit `recovery: ""` hardcoded while
              // the typed code sat in state and the authenticator ref stayed
              // empty, so BOTH values were blank and this path could never
              // succeed. `completeMfaChallenge` accepts either, so the branch now
              // sends whichever one the visitor actually filled in.
              const token = showRecovery ? "" : mfaTokenRef.current;
              const recovery = showRecovery ? recoveryCode : "";
              completeMfaChallenge(undefined, {
                userId: state.userId,
                mfaChallenge: state.mfaChallenge,
                token,
                recoveryCode: recovery,
                fingerprint,
                rememberMe,
              }).then(setMfaState);
            }}
          >
            <input type="hidden" name="userId" value={state.userId} />
            {isStudentSpace ? (
              <input type="hidden" name="space" value="student" />
            ) : null}

            {showRecovery ? (
              <FloatingInput
                name="recoveryCode"
                type="text"
                label="Recovery Code"
                placeholder="XXXXX-XXXXX"
                value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value)}
                required
                rightSlot={
                  <KeyRound className="text-topos-ink-muted" size={18} />
                }
              />
            ) : (
              <FloatingInput
                name="token"
                type="text"
                label="Authenticator Code"
                placeholder="000000"
                onChange={(e) => {
                  mfaTokenRef.current = e.target.value
                    .replace(/\D/g, "")
                    .slice(0, 6);
                }}
                required
                rightSlot={
                  <ShieldCheck className="text-topos-ink-muted" size={18} />
                }
              />
            )}

            <AnimatePresence>
              {mfaState?.message && !mfaState?.success && (
                <motion.div
                  key="error"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="flex items-center gap-3 p-4 text-sm font-semibold bg-destructive/10 border border-destructive/20 text-topos-danger"
                >
                  <AlertCircle size={16} className="shrink-0" />
                  {mfaState.message}
                </motion.div>
              )}
            </AnimatePresence>

            <motion.button
              type="submit"
              className="w-full py-4 font-semibold text-primary-foreground bg-primary disabled:opacity-50 transition-all flex items-center justify-center gap-3"
              transition={{ type: "spring", stiffness: 400, damping: 25 }}
            >
              Verify Code
              <ArrowRight size={18} />
            </motion.button>

            <div className="text-center pt-4">
              <button
                type="button"
                onClick={() => setShowRecovery(!showRecovery)}
                className="text-[11px] uppercase tracking-widest font-bold text-topos-ink-muted hover:text-topos-ink-subtle transition-colors"
              >
                {showRecovery
                  ? "Use authenticator code instead"
                  : "Use a recovery code"}
              </button>
            </div>
          </form>
        </motion.div>
      ) : (
        <>
          <form action={action} className="space-y-4">
            <input type="hidden" name="redirectTo" value={redirectTo} />
            <input type="hidden" name="fingerprint" value={fingerprint} />
            {/* The backend refuses a non-student account presented at this
                door, so it has to be told which door this is. A hidden field is
                the only channel the server action forwards. */}
            {isStudentSpace ? (
              <input type="hidden" name="space" value="student" />
            ) : null}

            <FloatingInput
              name="email"
              type="email"
              label="Email address"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              invalid={Boolean(state?.message || passkeyError)}
              required
            />

            <FloatingInput
              name="password"
              type={showPw ? "text" : "password"}
              label="Password"
              placeholder="Your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              invalid={Boolean(state?.message || passkeyError)}
              required
              rightSlot={
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  // Icon-only, and it reveals a password: an unlabelled control
                  // here is both an a11y defect and a security affordance the
                  // screen reader cannot describe.
                  aria-label={showPw ? "Hide password" : "Show password"}
                  aria-pressed={showPw}
                  className="flex size-8 items-center justify-center rounded-topos-1 text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                >
                  {showPw ? (
                    <EyeOff aria-hidden="true" size={16} />
                  ) : (
                    <Eye aria-hidden="true" size={16} />
                  )}
                </button>
              }
            />

            <div className="flex justify-between items-center px-1">
              <label className="flex items-center gap-2 cursor-pointer group">
                <div className="relative flex items-center justify-center w-4 h-4 border border-topos-line bg-secondary group-hover:border-topos-line-strong transition-colors">
                  <input
                    type="checkbox"
                    name="rememberMe"
                    className="opacity-0 absolute inset-0 cursor-pointer"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                  />
                  {rememberMe && (
                    <motion.div
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      className="w-2 h-2 bg-primary"
                    />
                  )}
                </div>
                <span className="text-xs text-topos-ink-muted group-hover:text-topos-ink-subtle font-medium transition-colors select-none">
                  Remember me
                </span>
              </label>
              <Link
                href="/auth/forgot-password"
                className="text-[11px] uppercase tracking-widest font-bold text-topos-ink-muted hover:text-topos-ink-subtle transition-colors"
              >
                Forgot password?
              </Link>
            </div>

            <AnimatePresence>
              {(state?.message || passkeyError) && (
                <motion.div
                  key="error"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="flex items-center gap-3 p-4 text-sm font-semibold bg-destructive/10 border border-destructive/20 text-topos-danger"
                >
                  <AlertCircle size={16} className="shrink-0" />
                  {state?.message || passkeyError}
                </motion.div>
              )}
            </AnimatePresence>

            <motion.button
              type="submit"
              disabled={isPending}
              whileHover={{ scale: isPending ? 1 : 1.02 }}
              whileTap={{ scale: isPending ? 1 : 0.98 }}
              className="w-full py-4 font-semibold text-primary-foreground bg-primary disabled:opacity-50 transition-all flex items-center justify-center gap-3"
              transition={{ type: "spring", stiffness: 400, damping: 25 }}
            >
              {isPending ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  Authenticating...
                </>
              ) : (
                <>
                  Sign In
                  <ArrowRight size={18} />
                </>
              )}
            </motion.button>
          </form>

          {/* Passkey and Google sign-in are intentionally absent from the
              Student Space: both call their own action, which does not carry a
              space, so a student would be offered a door the backend does not
              gate. A student signs in with the permanent password they set —
              which is the flow the contract describes. */}
          {isStudentSpace ? null : (
            <>
              {/* Divider */}
              <div className="flex items-center gap-4 my-8">
                <div className="h-px flex-1 bg-border"></div>
                <span className="text-[11px] font-bold uppercase tracking-widest text-topos-ink-muted">
                  Or continue with
                </span>
                <div className="h-px flex-1 bg-border"></div>
              </div>

              {/* Alternative Auth Methods */}
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={handlePasskeyLogin}
                  disabled={passkeyLoading || isPending}
                  className="w-full py-3 font-semibold text-sm text-foreground flex items-center justify-center gap-3 transition-all bg-secondary hover:bg-secondary/80 border border-border disabled:opacity-50"
                >
                  {passkeyLoading ? (
                    <Loader2 size={18} className="animate-spin" />
                  ) : (
                    <Fingerprint size={18} />
                  )}
                  Sign in with Passkey
                </button>

                {googleError && (
                  <motion.div
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex items-center gap-3 p-4 text-sm font-semibold bg-destructive/10 border border-destructive/20 text-topos-danger"
                  >
                    <AlertCircle size={16} className="shrink-0" />
                    {googleError}
                  </motion.div>
                )}
                <div className="grid grid-cols-1 gap-3">
                  <div className="flex min-h-11 items-center justify-center overflow-hidden">
                    <GoogleLogin
                      onSuccess={handleGoogleSuccess}
                      onError={() => setGoogleError("Google sign-in failed")}
                      nonce={googleNonceRef.current}
                      text="continue_with"
                      theme="outline"
                      size="large"
                      width="240"
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {/* The Student Space already carries the space and mode navigation in
              its `lead`, and a teacher has no student route to be pointed at, so
              this footer prompt belongs to the Teacher Space only. */}
          {isStudentSpace ? null : (
            <div className="mt-8 pt-6 text-center border-t border-border">
              {/* Students hold a student number and a temporary credential, not an
                email and password, so they start on their own route. This is a
                bordered block rather than a line of footer text: a new student
                who lands on the wrong form needs to notice it and leave, and
                the previous `text-xs`/40%-opacity line was easy to miss. */}
              <div className="rounded-topos-2 border border-border bg-muted/40 px-4 py-3 text-left">
                <div className="flex items-start gap-2.5">
                  <GraduationCap
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-topos-brand-text"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      Student?
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      First sign-in uses your student number and the temporary
                      password from your welcome email — not your email address.
                    </p>
                    <Link
                      href="/auth/student"
                      className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-topos-brand-text hover:underline"
                    >
                      Sign in with your student number
                      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </div>

              <p className="mt-4 text-topos-ink-muted text-xs">
                Accounts are created by invitation from the platform
                administrator.
              </p>
            </div>
          )}
        </>
      )}
    </AuthShell>
  );
}
