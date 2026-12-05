"use client";

import { useActionState, useEffect } from "react";
import { toast } from "sonner";

import { addAppealMessage } from "@/actions/appeals";
import { Button } from "@/components/ui/button";

/**
 * Adds one message to an appeal thread.
 *
 * One component for both sides, because the difference between them is a single
 * control: `canWriteInternal` renders the "internal note" checkbox, and only the
 * teacher's page passes it. A student's form therefore has no way to ask for
 * `INTERNAL` at all — and if one were sent anyway the backend refuses it rather
 * than downgrading, which is what keeps a caller from believing it wrote
 * something it did not.
 *
 * `authorSide` is absent on purpose: the server takes it from the session.
 */
export function AppealMessageForm({
  appealId,
  canWriteInternal = false,
  disabled = false,
}) {
  const [state, formAction, isPending] = useActionState(addAppealMessage, null);

  useEffect(() => {
    if (!state) return;

    if (state.success) {
      toast.success(state.message);
      return;
    }

    toast.error(state.message);
  }, [state]);

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="appealId" value={appealId} />

      <div className="space-y-1.5">
        <label
          htmlFor="appeal-message-body"
          className="text-xs text-topos-ink-muted"
        >
          Your message (1–4 000 characters)
        </label>
        <textarea
          id="appeal-message-body"
          name="body"
          required
          maxLength={4000}
          rows={3}
          disabled={disabled || isPending}
          className="w-full rounded-topos-2 border border-topos-line bg-topos-surface p-2 text-sm text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-topos-focus"
        />
      </div>

      {canWriteInternal ? (
        <label className="flex items-center gap-2 text-xs text-topos-ink-muted">
          <input
            type="checkbox"
            name="visibility"
            value="INTERNAL"
            className="size-4 accent-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
          />
          Internal note — the student never sees this
        </label>
      ) : null}

      <Button type="submit" size="sm" disabled={disabled || isPending}>
        {isPending ? "Sending…" : "Send"}
      </Button>

      {state?.success === false ? (
        <p role="alert" className="text-xs text-topos-danger">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
