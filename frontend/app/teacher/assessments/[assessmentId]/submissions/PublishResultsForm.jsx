"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { publishResults } from "@/actions/results";
import { Button } from "@/components/ui/button";

/**
 * Publishes one version's graded results to its students.
 *
 * A real `<form>` through `useActionState`: publication is a deliberate teacher
 * gesture with an outcome to report, so it is not an imperative call from a
 * button. The version is carried in a hidden field — it is the unit BR-7.2
 * publishes, and the panel below groups the review by version so the teacher
 * always knows which one this button affects.
 *
 * The outcome message distinguishes "18 published" from "nothing left to
 * publish": a repeat is a success (BR-7.2), not an error, and saying so is what
 * stops a teacher clicking again to see whether it worked.
 */
export function PublishResultsForm({
  assessmentId,
  versionId,
  versionNumber,
  disabled = false,
}) {
  const [state, formAction, isPending] = useActionState(publishResults, null);

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      return;
    }

    toast.error(state.message);
  }, [state]);

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="assessmentId" value={assessmentId} />
      <input type="hidden" name="versionId" value={versionId} />
      <Button type="submit" size="sm" disabled={isPending || disabled}>
        {isPending
          ? "Publishing…"
          : `Publish results${versionNumber ? ` (v${versionNumber})` : ""}`}
      </Button>
      {state?.success === false ? (
        <span role="alert" className="text-xs text-topos-danger">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
