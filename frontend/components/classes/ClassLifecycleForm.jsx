"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { archiveClass, restoreClass } from "@/actions/classes";
import { Button } from "@/components/ui/button";

/**
 * Archive / restore control.
 *
 * A non-form action still goes through `useActionState` with a real `<form>` and
 * a hidden identifier (AGENTS.md Data Flow rule 5) — no raw async handler and no
 * hand-rolled loading state.
 *
 * The button is not a delete: BR-1.8 forbids hard-deleting a class, so the only
 * lifecycle transition offered is the reversible one (BR-1.5 / BR-1.7).
 */
export function ClassLifecycleForm({ classId, status }) {
  const router = useRouter();
  const isArchived = status === "ARCHIVED";

  const [state, formAction, isPending] = useActionState(
    isArchived ? restoreClass : archiveClass,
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
    <form
      action={formAction}
      className="inline-flex flex-col items-start gap-1"
    >
      <input type="hidden" name="classId" value={classId} />

      <Button
        type="submit"
        size="sm"
        variant={isArchived ? "default" : "outline"}
        disabled={isPending}
      >
        {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {isArchived ? "Restore class" : "Archive class"}
      </Button>

      {state?.success === false ? (
        <span role="alert" className="text-xs text-topos-danger">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
