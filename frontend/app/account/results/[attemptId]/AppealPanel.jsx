"use client";

import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";

import { createAppeal } from "@/actions/appeals";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

/**
 * Files an appeal on a published result (FR-I-01, FR-I-02, FR-I-03).
 *
 * A real `<form>` through `useActionState`. The scope is chosen in the form: the
 * whole attempt, or one question — and choosing a question reveals a `<select>`
 * of the answered questions, each carrying its `answerId`, because § 8 requires
 * an answer id for a `QUESTION` appeal and the result payload is the only place
 * that id exists for a student.
 *
 * The student's explanation is required and at least 20 characters (BR-8.5); the
 * client checks the length for an immediate message and the backend checks it
 * again, which is where the authority is.
 *
 * Nothing here decides whether the appeal is accepted — the window, the
 * duplicates and the published-result precondition are the backend's answer, and
 * a refusal is rendered from its own message (a closed window and an already-open
 * appeal are different sentences, not one generic error).
 */
export function AppealPanel({ attemptId, questions }) {
  const [state, formAction, isPending] = useActionState(createAppeal, null);
  const [scope, setScope] = useState("OVERALL");

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      return;
    }

    toast.error(state.message);
  }, [state]);

  const answerable = questions.filter((question) => question.answerId);

  if (answerable.length === 0) {
    return (
      <p className="text-sm text-topos-ink-muted">
        There is nothing to appeal on this result.
      </p>
    );
  }

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="attemptId" value={attemptId} />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-topos-ink">
          What are you appealing?
        </legend>

        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="scope"
              value="OVERALL"
              checked={scope === "OVERALL"}
              onChange={() => setScope("OVERALL")}
            />
            The overall grade
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="scope"
              value="QUESTION"
              checked={scope === "QUESTION"}
              onChange={() => setScope("QUESTION")}
            />
            One question
          </label>
        </div>
      </fieldset>

      {scope === "QUESTION" ? (
        <Field label="Which question?" id="appeal-answer" required>
          <select
            id="appeal-answer"
            name="answerId"
            className="w-full rounded-topos-2 border border-topos-line bg-topos-surface p-2 text-sm text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-topos-focus"
          >
            <option value="">Choose a question…</option>
            {answerable.map((question) => (
              <option key={question.questionId} value={question.answerId}>
                {question.position}. {question.prompt} (
                {question.awarded ?? "—"}/{question.maxPoints ?? "—"})
              </option>
            ))}
          </select>
        </Field>
      ) : null}

      <Field
        label="Your explanation (at least 20 characters)"
        id="appeal-message"
        required
      >
        <textarea
          id="appeal-message"
          name="message"
          minLength={20}
          maxLength={4000}
          rows={4}
          className="w-full rounded-topos-2 border border-topos-line bg-topos-surface p-2 text-sm text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-topos-focus"
        />
      </Field>

      <Button type="submit" size="sm" disabled={isPending}>
        {isPending ? "Filing…" : "File an appeal"}
      </Button>

      {state?.success === false ? (
        <p role="alert" className="text-xs text-topos-danger">
          {state.message}
        </p>
      ) : null}

      {state?.success === false && state.code === "APPEAL_WINDOW_CLOSED" ? (
        <p className="text-xs text-topos-ink-muted">
          The appeal window for this result has closed. Contact your teacher if
          you believe this is a mistake.
        </p>
      ) : null}
    </form>
  );
}
