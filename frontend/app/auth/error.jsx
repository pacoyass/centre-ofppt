"use client";

import AuthShell from "@/components/auth/AuthShell";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import { ErrorState } from "@/components/ui/error-state";

/**
 * Error boundary for everything under `/auth`.
 *
 * It renders inside the public website frame (Turn 314), so a failure — a bad
 * invitation token, a failed server-side session lookup — still looks like the
 * website the visitor arrived on, with its navbar and a way to the login page,
 * instead of an unparented panel on a bare canvas. `reset` is provided by the
 * boundary, so recovery never requires a manual reload.
 *
 * No session is read here: an error boundary cannot await one, so the header
 * shows its anonymous call to action.
 */
export default function AuthError({ error, reset }) {
  return (
    <WebsiteLayout>
      <AuthShell>
        <ErrorState error={error} reset={reset} />
      </AuthShell>
    </WebsiteLayout>
  );
}
