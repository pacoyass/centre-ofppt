"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { withdrawAppeal } from "@/actions/appeals";
import { Button } from "@/components/ui/button";

/**
 * Withdraws the student's own appeal.
 *
 * Offered only from `SUBMITTED` — the page renders it when the backend's
 * `actions.canWithdraw` is true, which is the same rule the service enforces
 * (`409 APPEAL_NOT_WITHDRAWABLE` for anything else). Once the teacher has opened
 * the appeal it can no longer be taken back, so the button disappearing is the
 * honest state rather than a disabled control.
 *
 * Irreversible, so it is a `<form>` with an explicit confirmation label rather
 * than a bare button: withdrawing is final and does not free the scope for a new
 * appeal.
 */
export function WithdrawAppealForm({ appealId }) {
  const [state, formAction, isPending] = useActionState(withdrawAppeal, null);

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      return;
    }

    toast.error(state.message);
  }, [state]);

  if (state?.success) {
    return (
      <p className="text-xs text-topos-ink-muted">
        This appeal was withdrawn. It is closed.
      </p>
    );
  }

  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="appealId" value={appealId} />
      <Button type="submit" size="sm" variant="outline" disabled={isPending}>
        {isPending ? "Withdrawing…" : "Withdraw this appeal"}
      </Button>
      <p className="text-xs text-topos-ink-subtle">
        Withdrawing is final, and the same question cannot be appealed again.
      </p>
      {state?.success === false ? (
        <p role="alert" className="text-xs text-topos-danger">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
