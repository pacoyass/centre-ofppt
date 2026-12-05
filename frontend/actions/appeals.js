"use server";

import { revalidatePath } from "next/cache";

import { createAppealDAL, decideAppealDAL } from "@/data-access/appeals/dal";

/**
 * Appeal mutations — filing (student) and deciding (teacher).
 *
 * Both are real `<form>` actions with the `(prevState, formData)` shape
 * `useActionState` requires. Session and CSRF are re-checked inside the DAL
 * transports, never here.
 *
 * ## The decision form's adjustments
 *
 * `adjustments` are carried as JSON in one hidden field, because a decision may
 * change several answers at once and a `<form>` field per row would not survive
 * the round trip without a controlled array. The action **whitelists** every
 * entry before it leaves the server action boundary: `answerId` and
 * `awardedPoints` only, plus an optional `reason`. The backend validates ranges
 * and ownership; this guard only stops the field becoming a vector for arbitrary
 * JSON.
 *
 * ## Messages
 *
 * A refusal is returned, never thrown: the form has to render the backend's own
 * sentence — `APPEAL_WINDOW_CLOSED` and `APPEAL_ALREADY_OPEN` are states a student
 * must be able to read, not generic failures.
 */

/** The maximum number of adjustments one decision may carry. */
const MAX_ADJUSTMENTS = 50;

/**
 * @param {unknown} raw the hidden `adjustments` field
 * @returns {Array<{answerId: string, awardedPoints: string, reason?: string}>}
 */
function parseAdjustments(raw) {
  if (typeof raw !== "string" || raw.length === 0) return [];

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const adjustments = [];

  for (const entry of parsed.slice(0, MAX_ADJUSTMENTS)) {
    if (!entry || typeof entry !== "object") continue;

    const answerId =
      typeof entry.answerId === "string" ? entry.answerId.trim() : "";
    const awardedPoints =
      typeof entry.awardedPoints === "string"
        ? entry.awardedPoints.trim()
        : typeof entry.awardedPoints === "number"
          ? String(entry.awardedPoints)
          : "";

    if (!answerId || !awardedPoints) continue;

    const adjustment = { answerId, awardedPoints };

    if (typeof entry.reason === "string" && entry.reason.trim()) {
      adjustment.reason = entry.reason.trim();
    }

    adjustments.push(adjustment);
  }

  return adjustments;
}

/**
 * `POST /api/appeals` — file an appeal on a published result.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function createAppeal(_prevState, formData) {
  const attemptId = String(formData.get("attemptId") ?? "").trim();
  const scope = String(formData.get("scope") ?? "").trim();
  const answerId = String(formData.get("answerId") ?? "").trim();
  const message = String(formData.get("message") ?? "").trim();

  if (!attemptId) {
    return { success: false, message: "An attempt is required." };
  }

  if (scope !== "QUESTION" && scope !== "OVERALL") {
    return { success: false, message: "Choose what you are appealing." };
  }

  if (scope === "QUESTION" && !answerId) {
    return {
      success: false,
      message: "Choose the question you are appealing.",
    };
  }

  if (message.length < 20) {
    return {
      success: false,
      message: "Explain your appeal in at least 20 characters.",
    };
  }

  const result = await createAppealDAL({
    attemptId,
    scope,
    answerId: scope === "QUESTION" ? answerId : undefined,
    message,
  });

  if (!result.success) {
    return {
      success: false,
      kind: result.kind,
      code: result.code,
      message: result.message || "Your appeal could not be filed.",
      fieldErrors: result.fieldErrors ?? [],
    };
  }

  revalidatePath(`/account/results/${attemptId}`);
  revalidatePath("/account/appeals");

  return {
    success: true,
    appealId: result.appeal?.appealId ?? null,
    message: "Your appeal was filed.",
  };
}

/**
 * `PATCH /api/appeals/:appealId` — the teacher's decision.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function decideAppeal(_prevState, formData) {
  const appealId = String(formData.get("appealId") ?? "").trim();
  const status = String(formData.get("status") ?? "").trim();
  const decisionMessage = String(formData.get("decisionMessage") ?? "").trim();
  const adjustments = parseAdjustments(formData.get("adjustments"));

  if (!appealId) {
    return { success: false, message: "An appeal is required." };
  }

  if (status !== "ACCEPTED" && status !== "REJECTED") {
    return { success: false, message: "Choose accept or reject." };
  }

  if (decisionMessage.length === 0) {
    return { success: false, message: "An explanation is required." };
  }

  if (status === "REJECTED" && adjustments.length > 0) {
    return {
      success: false,
      message: "Rejecting an appeal cannot change a score.",
    };
  }

  const result = await decideAppealDAL(appealId, {
    status,
    decisionMessage,
    adjustments,
  });

  if (!result.success) {
    return {
      success: false,
      kind: result.kind,
      code: result.code,
      message: result.message || "The decision could not be saved.",
      fieldErrors: result.fieldErrors ?? [],
    };
  }

  revalidatePath("/teacher/appeals");
  revalidatePath(`/teacher/appeals/${appealId}`);

  const outcome = result.outcome;

  return {
    success: true,
    message: outcome?.scoreChanged
      ? `Decision saved. The score changed from ${outcome.previousScore} to ${outcome.newScore}.`
      : "Decision saved. No score was changed.",
    scoreChanged: outcome?.scoreChanged === true,
  };
}

/**
 * `POST /api/appeals/:appealId/messages` — add one message to the thread.
 *
 * A real `<form>` through `useActionState`. `authorSide` never appears: the
 * backend takes it from the session, and the schema refuses a body that names
 * it. A student may not ask for `INTERNAL` — the checkbox only exists in the
 * teacher's form — and if one sent it anyway the backend refuses rather than
 * downgrading, which is what the returned `kind` reports.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function addAppealMessage(_prevState, formData) {
  const appealId = String(formData.get("appealId") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();

  if (!appealId) {
    return { success: false, message: "An appeal is required." };
  }

  if (body.length < 1) {
    return { success: false, message: "Write a message first." };
  }

  if (body.length > 4000) {
    return {
      success: false,
      message: "A message is limited to 4 000 characters.",
    };
  }

  const result = await addAppealMessageDAL(appealId, {
    body,
    // Anything other than an explicit, checked `INTERNAL` is the visible value,
    // which is also the server's default.
    visibility:
      formData.get("visibility") === "INTERNAL"
        ? "INTERNAL"
        : "STUDENT_VISIBLE",
  });

  if (!result.success) {
    return {
      success: false,
      kind: result.kind,
      code: result.code,
      message: result.message || "Your message could not be sent.",
      fieldErrors: result.fieldErrors ?? [],
    };
  }

  revalidatePath(`/account/appeals/${appealId}`);
  revalidatePath(`/teacher/appeals/${appealId}`);

  return {
    success: true,
    message:
      formData.get("visibility") === "INTERNAL"
        ? "Internal note saved. The student cannot see it."
        : "Message sent.",
  };
}

/**
 * `POST /api/appeals/:appealId/withdraw` — the student takes the appeal back.
 *
 * A `<form>` rather than a bare button, like every other mutation: the student
 * is the session and the appeal is in a hidden field, so the action reaches the
 * transport with everything it needs and nothing it could forge.
 *
 * `APPEAL_NOT_WITHDRAWABLE` is a state, not a failure: the teacher opened the
 * appeal first, or a decision landed. The message says so instead of pretending
 * something broke.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function withdrawAppeal(_prevState, formData) {
  const appealId = String(formData.get("appealId") ?? "").trim();

  if (!appealId) {
    return { success: false, message: "An appeal is required." };
  }

  const result = await withdrawAppealDAL(appealId);

  if (!result.success) {
    return {
      success: false,
      kind: result.kind,
      code: result.code,
      message:
        result.code === "APPEAL_NOT_WITHDRAWABLE"
          ? "This appeal can no longer be withdrawn: your teacher has already taken it up, or it has been decided."
          : result.message || "This appeal could not be withdrawn.",
    };
  }

  revalidatePath(`/account/appeals/${appealId}`);
  revalidatePath("/account/appeals");

  return {
    success: true,
    message: "Your appeal was withdrawn.",
  };
}
