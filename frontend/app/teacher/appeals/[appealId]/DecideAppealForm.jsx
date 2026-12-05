"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { decideAppeal } from "@/actions/appeals";
import { Button } from "@/components/ui/button";

/**
 * The teacher's decision on one appeal (BR-8.9, BR-8.10, BR-8.11).
 *
 * A real `<form>` through `useActionState`. The explanation is mandatory — a
 * decision without one is refused by the action *and* by the backend.
 *
 * Rejection changes nothing; acceptance may carry a score adjustment. The
 * adjustment form is only offered for `ACCEPTED`, and it posts a single hidden
 * JSON field carrying `{answerId, awardedPoints, reason?}` per answer, which the
 * action whitelists before sending. The backend validates the range
 * (`0 ≤ awardedPoints ≤ maxPoints`), writes the `GradeHistory` row and recomputes
 * the result inside one locked transaction — nothing here computes a score.
 */
export function DecideAppealForm({ appealId, answers }) {
  const [state, formAction, isPending] = useActionState(decideAppeal, null);

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      return;
    }

    toast.error(state.message);
  }, [state]);

  return (
    <form
      action={formAction}
      className="space-y-3"
      onSubmit={(event) => {
        const form = event.currentTarget;
        const status = new FormData(form).get("status");

        const adjustments = Array.from(
          form.querySelectorAll("[data-adjustment-row]"),
        )
          .map((row) => {
            const answerId = row.getAttribute("data-answer-id");
            const awarded = row.querySelector("input[type='number']")?.value;

            if (!answerId || awarded === undefined || awarded === "")
              return null;

            return { answerId, awardedPoints: String(awarded) };
          })
          .filter(Boolean);

        const hidden = form.elements.namedItem("adjustments");
        if (hidden && status === "ACCEPTED" && adjustments.length > 0) {
          hidden.value = JSON.stringify(adjustments);
        } else if (hidden) {
          hidden.value = "";
        }
      }}
    >
      <input type="hidden" name="appealId" value={appealId} />
      <input type="hidden" name="adjustments" value="" />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-topos-ink">Decision</legend>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="status" value="ACCEPTED" defaultChecked />
            Accept
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="status" value="REJECTED" />
            Reject
          </label>
        </div>
      </fieldset>

      {answers.length > 0 ? (
        <details className="rounded-topos-2 border border-topos-line p-2">
          <summary className="cursor-pointer text-xs text-topos-ink-muted">
            Accept with a score adjustment (optional)
          </summary>
          <p className="mt-1 text-xs text-topos-ink-subtle">
            Only used when the decision is <strong>Accept</strong>. Leaving a
            field empty keeps the current award.
          </p>
          <ul className="mt-2 space-y-2">
            {answers.map((answer) => (
              <li
                key={answer.answerId}
                data-adjustment-row
                data-answer-id={answer.answerId}
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <span className="min-w-0 flex-1 truncate">
                  {answer.position}. {answer.prompt}
                </span>
                <span className="text-xs text-topos-ink-subtle">
                  {answer.awarded ?? "—"} / {answer.maxPoints ?? "—"}
                </span>
                <input
                  type="number"
                  min="0"
                  max={answer.maxPoints ?? undefined}
                  step="0.01"
                  placeholder="New award"
                  aria-label={`New award for question ${answer.position}`}
                  className="w-28 rounded-topos-2 border border-topos-line bg-topos-surface p-1 text-sm text-topos-ink tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                />
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="space-y-1.5">
        <label
          htmlFor="decision-message"
          className="text-xs text-topos-ink-muted"
        >
          Explanation (required — the student sees it)
        </label>
        <textarea
          id="decision-message"
          name="decisionMessage"
          required
          maxLength={4000}
          rows={4}
          className="w-full rounded-topos-2 border border-topos-line bg-topos-surface p-2 text-sm text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
        />
      </div>

      <Button type="submit" size="sm" disabled={isPending}>
        {isPending ? "Saving…" : "Save decision"}
      </Button>

      {state?.success === false ? (
        <p role="alert" className="text-xs text-topos-danger">
          {state.message}
        </p>
      ) : null}

      {state?.success ? (
        <p className="text-xs text-topos-ink-muted">{state.message}</p>
      ) : null}
    </form>
  );
}
