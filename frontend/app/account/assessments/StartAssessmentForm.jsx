"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { startAttempt } from "@/actions/attempts";
import { Button } from "@/components/ui/button";

/**
 * Starts (or resumes) the attempt on one assessment version.
 *
 * A real `<form>` through `useActionState`, like every other mutation in this
 * project: the action validates the field, the DAL owns the transport, and the
 * button disables itself while the action is pending.
 *
 * On success the page is revalidated and the student is sent to the version's
 * runner. The navigation carries only the version id — the attempt id is the
 * server's answer, read again by the runner page, so nothing about the attempt
 * is decided here.
 */
export function StartAssessmentForm({ versionId, label = "Start" }) {
  const router = useRouter();
  const [state, formAction, isPending] = useActionState(startAttempt, null);

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      // Normally unreachable: `startAttempt` redirects on success, so the action
      // never returns this state. Kept as a fallback so a future change that drops
      // the redirect degrades to "navigates on the second click" rather than to a
      // form that appears to do nothing.
      router.push(`/account/assessments/${versionId}`);
      return;
    }

    toast.error(state.message);
  }, [state, router, versionId]);

  return (
    <form action={formAction}>
      <input type="hidden" name="versionId" value={versionId} />
      <Button type="submit" size="sm" disabled={isPending}>
        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {isPending ? "Opening…" : label}
      </Button>
    </form>
  );
}
