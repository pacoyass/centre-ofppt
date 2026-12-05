import { Key, ShieldAlert, Smartphone } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchPasskeys, fetchUser } from "@/actions/auth-queries";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { config } from "@/lib/config";
import { MfaAuthenticatorForm, MfaPasskeyForm } from "./MfaRecoverySetupClient";

export const metadata = {
  title: "Recovery Setup",
};

/**
 * `/auth/mfa-recovery-setup` — the screen an account lands on when it is in
 * recovery mode and has to enrol a second factor before it can go anywhere.
 *
 * ## Why this page is in Slice 9
 *
 * Slice 6 listed this route in its scope table and closed its family as done, but
 * its own run notes record only ellipsis fixes here (`...` → `…`). The page
 * therefore still carried the **full legacy page ambience**: a `fixed inset-0`
 * overlay painting a 48px grid from hardcoded `rgba(255, 255, 255, 0.025)` — which
 * is invisible in the light theme because it assumes a dark canvas — plus a
 * `blur-[150px]` primary blob. It is the same construction Slice 8 deleted from
 * `/privacy`, `/terms` and `/threat-model`, and it survived here because the
 * per-directory guard only asked about ink, not about ambience.
 *
 * It also used `min-h-screen` (`100vh`), which is taller than the visible area on
 * mobile and pushes the only action behind the browser chrome, and the pre-token
 * vocabulary (`bg-primary`, `text-primary-foreground`, `bg-card`, `bg-background`,
 * and a `group-transition-colors` class that does not exist in Tailwind).
 *
 * ## What did not change
 *
 * The two guards (`fetchUser`, then `mfaRecoveryPending` → `PLATFORM_URL`), the
 * passkey read, and both forms. This is a restyle of the frame: the controls and
 * the redirect semantics are untouched, and the page keeps a single `h1`.
 *
 * `min-h-dvh` replaces `min-h-screen` because it measures the *visible* viewport on
 * mobile, so the enrol button is never pushed under the browser UI.
 */
export default async function MfaRecoverySetupPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");
  if (!user.mfaRecoveryPending) redirect(config.PLATFORM_URL);

  const passkeys = await fetchPasskeys();

  return (
    <div className="flex min-h-dvh flex-col bg-topos-canvas">
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-6 py-12">
        <Link
          href="/"
          className="mb-10 inline-flex w-fit items-center gap-2.5 rounded-topos-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-topos-focus"
        >
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center bg-topos-brand"
          >
            <svg
              aria-hidden="true"
              className="size-4 text-topos-on-brand"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
              />
            </svg>
          </span>
          <span className="font-topos-display text-base font-semibold text-topos-ink">
            TOPOS
          </span>
        </Link>

        <div className="space-y-8">
          <div className="space-y-4 text-center">
            <span
              aria-hidden="true"
              className="mx-auto mb-2 flex size-16 items-center justify-center bg-topos-brand-soft"
            >
              <ShieldAlert className="size-8 text-topos-brand-text" />
            </span>

            <h1 className="font-topos-display text-3xl font-semibold tracking-tight text-balance text-topos-ink">
              Recovery Setup
            </h1>

            <p className="inline-flex items-center gap-2 border border-topos-line bg-topos-surface px-3 py-1 text-xs font-medium text-topos-brand-text">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-topos-brand motion-safe:animate-pulse"
              />
              Action Required
            </p>

            <p className="text-sm/relaxed text-topos-ink-muted">
              Your account is in recovery mode. Configure an authentication
              method below to regain full access.
            </p>
          </div>

          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex size-10 items-center justify-center bg-topos-brand-soft"
                  >
                    <Smartphone className="size-5 text-topos-brand-text" />
                  </span>
                  <span>
                    Authenticator App
                    <span className="mt-0.5 block text-xs font-normal text-topos-ink-muted">
                      Two-factor authentication via TOTP
                    </span>
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-xs/relaxed text-topos-ink-muted">
                  Use an authenticator app like Google Authenticator or Authy to
                  generate one-time codes.
                </p>
                <MfaAuthenticatorForm />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="flex size-10 items-center justify-center bg-topos-brand-soft"
                  >
                    <Key className="size-5 text-topos-brand-text" />
                  </span>
                  <span>
                    Passkeys
                    <span className="mt-0.5 block text-xs font-normal text-topos-ink-muted">
                      Passwordless authentication
                    </span>
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {passkeys && passkeys.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs text-topos-ink-muted">
                      You have {passkeys.length} passkey
                      {passkeys.length !== 1 ? "s" : ""} registered.
                    </p>
                    {passkeys.map((pk) => (
                      <div
                        key={pk.id}
                        className="flex items-center justify-between border border-topos-line bg-topos-surface-sunken px-4 py-3"
                      >
                        <span className="text-xs text-topos-ink">
                          {pk.name || "Passkey"}
                        </span>
                        <span className="text-[11px] tracking-[0.14em] text-topos-ink-subtle uppercase">
                          Ready
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-topos-ink-muted">
                    No passkeys registered. Set up a passkey for quick, secure
                    sign-in.
                  </p>
                )}

                <MfaPasskeyForm
                  passkeyLabel={
                    passkeys && passkeys.length > 0
                      ? "Add Another Passkey"
                      : "Create a Passkey"
                  }
                />
              </CardContent>
            </Card>
          </div>

          <div className="text-center">
            <Link
              href="/auth/login"
              className="inline-flex min-h-11 items-center rounded-topos-1 text-xs text-topos-ink-muted underline decoration-topos-line-strong decoration-1 underline-offset-4 transition-colors hover:text-topos-ink hover:decoration-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
            >
              Back to login
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
