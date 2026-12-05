"use client";

import { useActionState } from "react";

import { deleteQuestion } from "@/actions/questions";
import { Button } from "@/components/ui/button";

/**
 * The remove control for one draft question.
 *
 * A one-click operation still goes through `useActionState` with a real
 * `<form>` and a hidden id, rather than an ad-hoc async handler. The error, when
 * one comes back, is rendered beside the control that produced it.
 */
export function QuestionDelete({ assessmentId, questionId, position }) {
  const [state, formAction, isPending] = useActionState(deleteQuestion, null);

  return (
    <div className="flex flex-col items-end gap-1">
      <form action={formAction}>
        <input type="hidden" name="assessmentId" value={assessmentId} />
        <input type="hidden" name="questionId" value={questionId} />
        <Button
          type="submit"
          variant="ghost"
          size="sm"
          disabled={isPending}
          aria-label={`Delete question ${position}`}
        >
          {isPending ? "Deleting..." : "Delete"}
        </Button>
      </form>

      {state?.success === false ? (
        <p role="alert" className="text-xs text-topos-danger">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}
