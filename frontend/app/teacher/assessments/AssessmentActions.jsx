"use client";

import { useActionState } from "react";

import {
  archiveAssessment,
  publishAssessment,
  restoreAssessment,
} from "@/actions/assessments";
import { Button } from "@/components/ui/button";

/**
 * The lifecycle control for one assessment.
 *
 * A `DRAFT` can be published or archived; a `PUBLISHED` one can only be
 * archived; an `ARCHIVED` one can be restored. Each button is its own form with
 * a hidden id, because a one-click operation still goes through
 * `useActionState` with a real `<form>` rather than an ad-hoc async handler.
 *
 * The error, when one comes back, is rendered next to the control that produced
 * it — publishing a draft with no class assigned is the expected refusal, and it
 * belongs here rather than in a page-level banner.
 */
export function AssessmentActions({ assessmentId, status }) {
  const [publishState, publishAction, isPublishing] = useActionState(
    publishAssessment,
    null,
  );
  const [archiveState, archiveAction, isArchiving] = useActionState(
    archiveAssessment,
    null,
  );
  const [restoreState, restoreAction, isRestoring] = useActionState(
    restoreAssessment,
    null,
  );

  const failure = [publishState, archiveState, restoreState].find(
    (state) => state?.success === false,
  );

  const busy = isPublishing || isArchiving || isRestoring;

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {status === "DRAFT" ? (
          <form action={publishAction}>
            <input type="hidden" name="assessmentId" value={assessmentId} />
            <Button type="submit" variant="outline" size="sm" disabled={busy}>
              {isPublishing ? "Publishing..." : "Publish"}
            </Button>
          </form>
        ) : null}

        {status === "ARCHIVED" ? (
          <form action={restoreAction}>
            <input type="hidden" name="assessmentId" value={assessmentId} />
            <Button type="submit" variant="outline" size="sm" disabled={busy}>
              {isRestoring ? "Restoring..." : "Restore"}
            </Button>
          </form>
        ) : (
          <form action={archiveAction}>
            <input type="hidden" name="assessmentId" value={assessmentId} />
            <Button type="submit" variant="ghost" size="sm" disabled={busy}>
              {isArchiving ? "Archiving..." : "Archive"}
            </Button>
          </form>
        )}
      </div>

      {failure ? (
        <p role="alert" className="text-xs text-topos-danger">
          {failure.message}
        </p>
      ) : null}
    </div>
  );
}
