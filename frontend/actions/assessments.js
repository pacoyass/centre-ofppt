"use server";

import { revalidatePath } from "next/cache";

import {
  archiveAssessmentDAL,
  createAssessmentDAL,
  publishAssessmentDAL,
  restoreAssessmentDAL,
  updateAssessmentDAL,
} from "@/data-access/assessments/dal";

/**
 * Assessment mutations.
 *
 * Every action has the `(prevState, formData)` shape `useActionState` requires:
 * form mutations map the form fields onto the API body, one-click lifecycle
 * actions carry their subject in a hidden field. Session and CSRF are re-checked
 * inside the DAL transports, never here — an action is reachable by a direct
 * POST, so a page-level guard would not protect it.
 */

/** The list and this assessment's own page both show the record. */
function revalidateAssessments(assessmentId) {
  revalidatePath("/teacher/assessments");
  revalidatePath("/teacher");
  if (assessmentId) revalidatePath(`/teacher/assessments/${assessmentId}`);
}

/**
 * Reads a trimmed string from the form, or `undefined` when the field is
 * absent — so an untouched field is "not supplied" rather than "cleared".
 */
function optionalText(formData, name) {
  if (!formData.has(name)) return undefined;
  const value = String(formData.get(name) ?? "").trim();
  return value.length > 0 ? value : "";
}

/** Numbers arrive as strings; an empty field means "not supplied". */
function optionalNumber(formData, name) {
  const raw = String(formData.get(name) ?? "").trim();
  if (raw.length === 0) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * An ISO instant, `""` when the field was cleared, or `undefined` when it was
 * never supplied.
 *
 * `<input type="datetime-local">` yields `2026-11-28T10:00` — no zone. The
 * backend requires an offset, so the value is read as the browser's local time
 * and converted once here, which is the only place the two formats meet.
 */
function optionalInstant(formData, name) {
  if (!formData.has(name)) return undefined;

  const raw = String(formData.get(name) ?? "").trim();
  if (raw.length === 0) return "";

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

/** `classGroupIds` arrives as one value per checkbox. */
function selectedClassIds(formData) {
  return formData
    .getAll("classGroupIds")
    .map((value) => String(value))
    .filter(Boolean);
}

/**
 * `POST /api/assessments`.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function createAssessment(_prevState, formData) {
  const type = String(formData.get("type") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();

  if (type !== "EXERCISE" && type !== "EXAM") {
    return { success: false, message: "Choose exercise or exam." };
  }

  if (!title) {
    return { success: false, message: "A title is required." };
  }

  const body = { type, title };

  const description = optionalText(formData, "description");
  if (description) body.description = description;

  const instructions = optionalText(formData, "instructions");
  if (instructions) body.instructions = instructions;

  const durationMinutes = optionalNumber(formData, "durationMinutes");
  if (durationMinutes !== undefined) body.durationMinutes = durationMinutes;

  const maxAttempts = optionalNumber(formData, "maxAttempts");
  if (maxAttempts !== undefined) body.maxAttempts = maxAttempts;

  const openAt = optionalInstant(formData, "openAt");
  if (openAt) body.openAt = openAt;

  const closeAt = optionalInstant(formData, "closeAt");
  if (closeAt) body.closeAt = closeAt;

  const classGroupIds = selectedClassIds(formData);
  if (classGroupIds.length > 0) body.classGroupIds = classGroupIds;

  const result = await createAssessmentDAL(body);

  if (!result.success) {
    return {
      success: false,
      message: result.message || "Could not create it.",
    };
  }

  revalidateAssessments(result.assessmentId);

  return {
    success: true,
    message: result.message,
    assessmentId: result.assessmentId,
  };
}

/**
 * `PATCH /api/assessments/:assessmentId` — a draft correction.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function updateAssessment(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();

  if (!assessmentId) {
    return { success: false, message: "A draft is required." };
  }

  const body = {};

  const title = optionalText(formData, "title");
  if (title !== undefined) body.title = title;

  const description = optionalText(formData, "description");
  if (description !== undefined) body.description = description;

  const instructions = optionalText(formData, "instructions");
  if (instructions !== undefined) body.instructions = instructions;

  const durationMinutes = optionalNumber(formData, "durationMinutes");
  if (durationMinutes !== undefined) body.durationMinutes = durationMinutes;

  const maxAttempts = optionalNumber(formData, "maxAttempts");
  if (maxAttempts !== undefined) body.maxAttempts = maxAttempts;

  const openAt = optionalInstant(formData, "openAt");
  if (openAt !== undefined) body.openAt = openAt;

  const closeAt = optionalInstant(formData, "closeAt");
  if (closeAt !== undefined) body.closeAt = closeAt;

  if (Object.keys(body).length === 0) {
    return { success: false, message: "Nothing to save." };
  }

  const result = await updateAssessmentDAL(assessmentId, body);

  if (!result.success) {
    return { success: false, message: result.message || "Could not save it." };
  }

  revalidateAssessments(assessmentId);
  return { success: true, message: result.message };
}

/**
 * `POST /api/assessments/:assessmentId/publish`.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function publishAssessment(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();

  if (!assessmentId) {
    return { success: false, message: "An assessment is required." };
  }

  const result = await publishAssessmentDAL(assessmentId);

  if (!result.success) {
    return { success: false, message: result.message || "Could not publish." };
  }

  revalidateAssessments(assessmentId);
  return { success: true, message: result.message };
}

/**
 * `POST /api/assessments/:assessmentId/archive`.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function archiveAssessment(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();

  if (!assessmentId) {
    return { success: false, message: "An assessment is required." };
  }

  const result = await archiveAssessmentDAL(assessmentId);

  if (!result.success) {
    return { success: false, message: result.message || "Could not archive." };
  }

  revalidateAssessments(assessmentId);
  return { success: true, message: result.message };
}

/**
 * `POST /api/assessments/:assessmentId/restore`.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function restoreAssessment(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();

  if (!assessmentId) {
    return { success: false, message: "An assessment is required." };
  }

  const result = await restoreAssessmentDAL(assessmentId);

  if (!result.success) {
    return { success: false, message: result.message || "Could not restore." };
  }

  revalidateAssessments(assessmentId);
  return { success: true, message: result.message };
}
