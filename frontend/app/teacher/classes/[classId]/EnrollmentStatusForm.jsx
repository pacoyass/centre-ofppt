"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { updateEnrollmentStatus } from "@/actions/enrollments";
import { Button } from "@/components/ui/button";

/**
 * One BR-2.3 transition as a button.
 *
 * A non-form action still goes through `useActionState` with a real `<form>` and
 * hidden fields (AGENTS.md Data Flow rule 5) — no raw async handler and no
 * hand-rolled loading state. Each transition is its own form because a form has
 * exactly one submit target.
 *
 * Nothing is hard-deleted: withdrawing keeps the enrollment row and its history
 * (BR-2.6), which is why the only actions offered are state changes.
 */
function StatusButton({ enrollmentId, classId, target, label, variant }) {
  const router = useRouter();

  const [state, formAction, isPending] = useActionState(
    updateEnrollmentStatus,
    null,
  );

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      router.refresh();
      return;
    }

    toast.error(state.message);
  }, [state, router]);

  return (
    <form action={formAction} className="inline-flex">
      <input type="hidden" name="enrollmentId" value={enrollmentId} />
      <input type="hidden" name="classId" value={classId} />
      <input type="hidden" name="status" value={target} />

      <Button
        type="submit"
        size="sm"
        variant={variant}
        disabled={isPending}
        title={label}
      >
        {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
        {label}
      </Button>

      {state?.success === false ? (
        <span
          role="alert"
          className="ml-2 self-center text-xs text-topos-danger"
        >
          {state.message}
        </span>
      ) : null}
    </form>
  );
}

/**
 * The transitions legal for the current status.
 *
 * BR-2.3 authorises `ACTIVE → WITHDRAWN`, `ACTIVE → COMPLETED` and reactivation
 * back to `ACTIVE`. `WITHDRAWN → COMPLETED` and its mirror are refused by the
 * backend, so they are not offered here — the service stays the authority, and
 * anything it refuses is still surfaced verbatim by the button that tried.
 */
export function EnrollmentStatusForm({ enrollmentId, classId, status }) {
  if (status === "ACTIVE") {
    return (
      <div className="flex flex-wrap gap-2">
        <StatusButton
          enrollmentId={enrollmentId}
          classId={classId}
          target="COMPLETED"
          label="Complete"
          variant="outline"
        />
        <StatusButton
          enrollmentId={enrollmentId}
          classId={classId}
          target="WITHDRAWN"
          label="Withdraw"
          variant="ghost"
        />
      </div>
    );
  }

  return (
    <StatusButton
      enrollmentId={enrollmentId}
      classId={classId}
      target="ACTIVE"
      label="Reactivate"
      variant="outline"
    />
  );
}
