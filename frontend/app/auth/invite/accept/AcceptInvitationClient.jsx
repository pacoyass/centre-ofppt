"use client";

import Link from "next/link";
import { useActionState } from "react";
import { acceptInvitation, completeInvitationAction } from "@/actions/auth";
import AuthShell from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/status-pill";

const INITIAL = { success: false, message: "" };

/**
 * Password expectations, stated once as prose.
 *
 * These are intentionally NOT live pass/fail checks: the control is the
 * backend's shared `passwordSchema`, and a browser-side copy would drift away
 * from it and start disagreeing with the only authority that matters.
 */
const PASSWORD_HINT =
  "At least 12 characters, including upper and lower case, a number and a symbol.";

function Notice({ message }) {
  if (!message) return null;

  return (
    <div
      role="alert"
      className="mb-6 flex items-start gap-3 rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft px-4 py-3"
    >
      <p className="text-sm text-topos-ink">{message}</p>
    </div>
  );
}

function Field({ id, label, hint, ...props }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-topos-ink">
        {label}
      </label>
      <Input id={id} className="h-11 text-sm" {...props} />
      {hint && <p className="text-xs text-topos-ink-muted">{hint}</p>}
    </div>
  );
}

/**
 * Shared success surface.
 *
 * The action always points at `/auth/login`, which is correct in both cases for
 * one reason: it is an auth route, so the middleware forwards an already signed
 * in visitor to the workspace their roles resolve to. A complete invitation
 * sends the invitee to sign in; a linked one sends them onward.
 */
function SuccessPanel({
  roleName,
  message,
  actionLabel = "Continue to sign in",
}) {
  return (
    <div className="flex flex-col items-start gap-4">
      <StatusPill tone="success" dot>
        Invitation accepted
      </StatusPill>
      <h1 className="text-2xl font-semibold tracking-tight text-topos-ink">
        Your account is ready
      </h1>
      <p className="text-sm text-topos-ink-muted">
        {message ||
          (roleName
            ? `Your account has the ${roleName} role. Sign in with your email address and the password you just chose.`
            : "Sign in with your email address and the password you just chose.")}
      </p>
      <Button asChild size="lg" className="h-11 w-full text-sm">
        <Link href="/auth/login">{actionLabel}</Link>
      </Button>
    </div>
  );
}

/**
 * A dead or blocked link.
 *
 * Rendered as a real panel with a real `<h1>`, not through `EmptyState`: that
 * primitive fixes its title as a `<p>`, which would leave the page with no
 * heading at all. This is also not an empty collection - it is a terminal
 * answer, and it is the only thing on the page.
 */
function Terminal({ title, description, action }) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-topos-3 border border-topos-line bg-topos-surface-sunken px-6 py-8">
      <h1 className="text-2xl font-semibold tracking-tight text-topos-ink">
        {title}
      </h1>
      <p className="text-sm text-topos-ink-muted">{description}</p>
      {action}
    </div>
  );
}

function LoginAction() {
  return (
    <Button asChild variant="outline" size="lg" className="h-11 text-sm">
      <Link href="/auth/login">Go to sign in</Link>
    </Button>
  );
}

/**
 * Completes the invitation for an invitee who has no account yet.
 */
function CompleteAccountForm({ token, roleName }) {
  const [state, formAction, pending] = useActionState(
    completeInvitationAction,
    INITIAL,
  );

  if (state?.success) {
    return (
      <SuccessPanel
        roleName={state.roleName ?? roleName}
        message={state.message}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        {roleName && (
          <StatusPill tone="brand" dot>
            {roleName}
          </StatusPill>
        )}
        <h1 className="text-2xl font-semibold tracking-tight text-topos-ink">
          Create your account
        </h1>
        <p className="text-sm text-topos-ink-muted">
          Choose a password for the account this invitation was sent to. You
          will sign in with it once you are done.
        </p>
      </div>

      <Notice message={state?.success === false ? state.message : ""} />

      <form action={formAction} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="token" value={token} />

        <Field
          id="invite-password"
          name="password"
          type="password"
          label="Password"
          hint={PASSWORD_HINT}
          autoComplete="new-password"
          required
          minLength={12}
        />

        <Field
          id="invite-password-confirmation"
          name="passwordConfirmation"
          type="password"
          label="Confirm password"
          autoComplete="new-password"
          required
          minLength={12}
        />

        <Button
          type="submit"
          size="lg"
          className="h-11 w-full text-sm"
          disabled={pending}
        >
          {pending ? "Creating your account\u2026" : "Create account"}
        </Button>
      </form>

      <p className="text-xs text-topos-ink-subtle">
        This link can be used once and expires on its own.
      </p>
    </div>
  );
}

/**
 * Links the invitation to an account that already exists.
 *
 * Only reachable when the visitor is signed in. The backend still enforces that
 * the session's address is the invited one, so a signed-in visitor on a shared
 * browser cannot claim an invitation meant for somebody else.
 */
function AcceptExistingForm({ token, roleName }) {
  const [state, formAction, pending] = useActionState(
    acceptInvitation,
    INITIAL,
  );

  if (state?.success) {
    return (
      <SuccessPanel
        roleName={state.data?.roleName ?? roleName}
        message="Your account now holds this role. You can continue to your workspace."
        actionLabel="Go to your workspace"
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        {roleName && (
          <StatusPill tone="brand" dot>
            {roleName}
          </StatusPill>
        )}
        <h1 className="text-2xl font-semibold tracking-tight text-topos-ink">
          An account already exists
        </h1>
        <p className="text-sm text-topos-ink-muted">
          You are signed in, so this invitation can be added to your existing
          account. Your current access and password stay as they are.
        </p>
      </div>

      <Notice message={state?.success === false ? state.message : ""} />

      <form action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="token" value={token} />
        <Button
          type="submit"
          size="lg"
          className="h-11 w-full text-sm"
          disabled={pending}
        >
          {pending ? "Adding the role\u2026" : "Accept invitation"}
        </Button>
      </form>
    </div>
  );
}

/**
 * The frame around the invitation content.
 *
 * It is always the shared `AuthShell` content column: the page itself renders
 * the public website frame (`WebsiteLayout`), which owns the navbar, the single
 * `<main>` landmark and the footer (Turn 314). This component therefore renders
 * no navigation and no second landmark, and it never decides which chrome a
 * visitor may see — invitation acceptance is a website page for anonymous and
 * signed-in recipients alike.
 */
export default function AcceptInvitationClient({
  token,
  status,
  isSignedIn,
  accountHref = null,
  accountLabel = "Back to your workspace",
}) {
  const state = status?.state ?? "invalid";
  const roleName = status?.roleName ?? null;

  // Signed-in visitors get one link back to where they belong — the console for
  // administrators, a workspace for everyone else. Signed-out invitees get
  // nothing: there is nowhere for them to go yet, and the sign-in link lives in
  // each terminal state where it is actually the next step.
  const accountAction = accountHref ? (
    <Link
      href={accountHref}
      className="shrink-0 text-sm font-medium text-topos-ink-muted underline-offset-4 hover:text-topos-ink hover:underline"
    >
      {accountLabel}
    </Link>
  ) : null;

  if (state === "pending") {
    return (
      <AuthShell actions={accountAction}>
        <CompleteAccountForm token={token} roleName={roleName} />
      </AuthShell>
    );
  }

  if (state === "account_exists" && isSignedIn) {
    return (
      <AuthShell actions={accountAction}>
        <AcceptExistingForm token={token} roleName={roleName} />
      </AuthShell>
    );
  }

  let title;
  let description;

  switch (state) {
    case "account_exists":
      title = "An account already exists for this invitation";
      description =
        "Sign in with that account and open this link again to add the role. Your password is not changed by accepting an invitation.";
      break;
    case "accepted":
      title = "This invitation has already been accepted";
      description =
        "Sign in to continue to your workspace, or ask an administrator for a new invitation if you need a different role.";
      break;
    case "revoked":
      title = "This invitation was revoked";
      description =
        "An administrator cancelled it. Ask for a new invitation if you still need access.";
      break;
    case "expired":
      title = "This invitation has expired";
      description =
        "Invitations are time limited. Ask an administrator to send you a new one.";
      break;
    case "unavailable":
      title = "We could not check this invitation";
      description =
        "The service is temporarily unreachable. Reload this page in a moment; your link has not been used.";
      break;
    default:
      title = "This invitation link is not valid";
      description =
        "The link may be incomplete or no longer recognised. Check that you copied the whole address from the email, or ask an administrator for a new invitation.";
      break;
  }

  return (
    <AuthShell actions={accountAction}>
      <Terminal
        title={title}
        description={description}
        action={<LoginAction />}
      />
    </AuthShell>
  );
}
