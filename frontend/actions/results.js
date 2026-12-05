"use server";

import { revalidatePath } from "next/cache";

import { publishResultsDAL } from "@/data-access/results/dal";

/**
 * Result mutations — publication only.
 *
 * Grade overrides and appeal decisions are deliberately absent from this slice
 * (the owner's scope): the only write here changes **who may read a value that
 * already exists**, never the value itself.
 *
 * A real `<form>` through `useActionState`, like every other mutation in this
 * project: publication has no body, but it is still a user gesture with an
 * outcome to report, so it is a form action rather than an imperative call.
 *
 * A repeat call is a success with `published: 0` (BR-7.2 idempotency) and the
 * message says so; refusing it would make a harmless retry look like a failure.
 */

/**
 * `POST /api/assessments/:assessmentId/versions/:versionId/publish-results`.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function publishResults(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();
  const versionId = String(formData.get("versionId") ?? "").trim();

  if (!assessmentId || !versionId) {
    return { success: false, message: "An assessment version is required." };
  }

  const result = await publishResultsDAL(assessmentId, versionId);

  if (!result.success) {
    return {
      success: false,
      kind: result.kind,
      code: result.code,
      message: result.message || "The results could not be published.",
    };
  }

  const outcome = result.outcome ?? { published: 0, skipped: 0 };

  // The list and the review both show the publication state.
  revalidatePath(`/teacher/assessments/${assessmentId}/submissions`);
  revalidatePath(`/teacher/assessments/${assessmentId}`);

  return {
    success: true,
    published: outcome.published,
    skipped: outcome.skipped,
    message:
      outcome.published > 0
        ? `${outcome.published} result${outcome.published === 1 ? "" : "s"} published.`
        : "Nothing left to publish — those results were already visible.",
  };
}
