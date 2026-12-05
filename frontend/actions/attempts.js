"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  saveAnswersDAL,
  startAttemptDAL,
  submitAttemptDAL,
} from "@/data-access/attempts/dal";

/**
 * Attempt mutations — start, autosave, submit.
 *
 * Session and CSRF are re-checked inside the DAL transports, never here: an
 * action is reachable by a direct POST, so a page-level guard would not protect
 * it.
 *
 * ## Start and submit are form actions
 *
 * Both have the `(prevState, formData)` shape `useActionState` requires, and both
 * are rendered as a real `<form>`. Submit carries the current answers in a hidden
 * field and **saves them first**, so the browser's last keystrokes cannot be lost
 * to a debounce that had not fired yet: the flush is structural rather than a
 * timer the client has to win.
 *
 * ## Autosave is not a form action, on purpose
 *
 * `saveAnswersProgress` is called imperatively from a debounce. There is no form
 * to submit and no user gesture behind it, so wrapping it in one would be
 * ceremony around a background save. Everything else about it is the same: the
 * DAL owns the transport, the session and CSRF are re-verified there, and the
 * client never sees a raw payload.
 */

/** Answers that will be sent: a whitelist, because the payload came from a browser. */
const MAX_BATCH_ENTRIES = 500;

/**
 * Reads the hidden `answersPayload` field into the API's batch shape.
 *
 * Anything that is not a well-formed entry is **dropped**, not repaired: the
 * backend is the authority on what a question accepts, and it answers `400`
 * `VALIDATION_FAILED` for a payload it disagrees with. This function only
 * guarantees the action cannot be turned into a vector for arbitrary fields.
 *
 * @param {unknown} raw
 * @returns {Array<{questionId: string, textAnswer?: string, selectedOptionIds?: string[]}>}
 */
function parseAnswersPayload(raw) {
  if (typeof raw !== "string" || raw.length === 0) return [];

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const batch = [];

  for (const entry of parsed.slice(0, MAX_BATCH_ENTRIES)) {
    if (!entry || typeof entry !== "object") continue;

    const questionId =
      typeof entry.questionId === "string" ? entry.questionId.trim() : "";
    if (!questionId) continue;

    const shape = { questionId };

    if (typeof entry.textAnswer === "string") {
      shape.textAnswer = entry.textAnswer;
    }

    if (Array.isArray(entry.selectedOptionIds)) {
      shape.selectedOptionIds = entry.selectedOptionIds.filter(
        (id) => typeof id === "string" && id.length > 0,
      );
    }

    batch.push(shape);
  }

  return batch;
}

/**
 * `POST /api/attempts` — start, or resume, the attempt on a version.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function startAttempt(_prevState, formData) {
  const versionId = String(formData.get("versionId") ?? "").trim();

  if (!versionId) {
    return { success: false, message: "An assessment is required." };
  }

  const result = await startAttemptDAL(versionId);

  if (!result.success) {
    return {
      success: false,
      kind: result.kind,
      code: result.code,
      message: result.message || "This attempt could not be started.",
    };
  }

  // The list shows the new state, and the runner reads the attempt id it needs.
  revalidatePath("/account/assessments");

  // Navigation is served from here, not from the client.
  //
  // It used to be a `router.push` in `StartAssessmentForm`'s effect on
  // `state.success`, and that could not work: `revalidatePath` above re-renders the
  // list, `AssessmentRow` renders this form only while the row is `AVAILABLE`, and
  // the row becomes `IN_PROGRESS` — so the revalidation unmounts the one component
  // whose effect was going to navigate, and the success state was discarded with it.
  // The observable result was an attempt that existed while the student stayed on
  // the list. A redirect is atomic with the action: it cannot be unmounted.
  redirect(`/account/assessments/${versionId}`);
}

/**
 * Autosave — one batch of answers for this attempt.
 *
 * Called from a debounce, so it takes the payload directly rather than a
 * `FormData`. `conflict` is a *success* with a notice: the server stored the
 * batch and moved on from the revision the client sent (BR-5.14), and the next
 * save uses the revision returned here.
 *
 * @param {{attemptId?: string, baseRevision?: number, answers?: unknown}} input
 */
export async function saveAnswersProgress(input) {
  const attemptId =
    typeof input?.attemptId === "string" ? input.attemptId.trim() : "";
  const baseRevision = Number.isInteger(input?.baseRevision)
    ? input.baseRevision
    : null;
  const answers = Array.isArray(input?.answers) ? input.answers : [];

  if (!attemptId || baseRevision === null) {
    return { success: false, message: "This attempt could not be saved." };
  }

  const result = await saveAnswersDAL(attemptId, { baseRevision, answers });

  if (!result.success) {
    return {
      success: false,
      kind: result.kind,
      code: result.code,
      message: result.message || "Your answer could not be saved.",
    };
  }

  // No `revalidatePath` here: the runner owns this state while the student types,
  // and re-rendering the page on every batch would fight the form for focus.
  return {
    success: true,
    message: "",
    revision: result.saved?.revision ?? null,
    conflict: result.saved?.conflict === true,
    savedAt: result.saved?.savedAt ?? null,
  };
}

/**
 * Submit — saves the answers carried by the form, then submits.
 *
 * The save can fail without stopping the submit in exactly one case: a `409`
 * means the attempt already moved on (it was submitted, or expired), and the
 * submit itself is the call that reports that state truthfully. Every other
 * failure is returned as-is, so an unreachable backend never produces a "your
 * answers were submitted" message.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function submitAttempt(_prevState, formData) {
  const attemptId = String(formData.get("attemptId") ?? "").trim();

  if (!attemptId) {
    return { success: false, message: "An attempt is required." };
  }

  const answers = parseAnswersPayload(formData.get("answersPayload"));
  const baseRevision = Number.parseInt(
    String(formData.get("revision") ?? ""),
    10,
  );

  if (answers.length > 0 && Number.isInteger(baseRevision)) {
    const saved = await saveAnswersDAL(attemptId, { baseRevision, answers });

    if (!saved.success && saved.kind !== "conflict") {
      return {
        success: false,
        kind: saved.kind,
        code: saved.code,
        message:
          saved.message ||
          "Your last answers could not be saved, so nothing was submitted.",
      };
    }
  }

  const result = await submitAttemptDAL(attemptId);

  if (!result.success) {
    return {
      success: false,
      kind: result.kind,
      code: result.code,
      message: result.message || "This attempt could not be submitted.",
    };
  }

  revalidatePath("/account/assessments");
  revalidatePath(`/account/assessments/${formData.get("versionId") ?? ""}`);

  return {
    success: true,
    alreadySubmitted: result.submitted?.alreadySubmitted === true,
    // `result` is null until the attempt's result is published (BR-7.3). The
    // action forwards it unchanged rather than defaulting an object: the UI must
    // handle "not published yet" explicitly, and never shows a score before then.
    result: result.submitted?.result ?? null,
    message:
      result.submitted?.alreadySubmitted === true
        ? "This attempt had already been submitted."
        : "Your answers have been submitted.",
  };
}
