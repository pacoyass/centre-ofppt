"use server";

import { revalidatePath } from "next/cache";

import {
  createQuestionDAL,
  deleteQuestionDAL,
  updateQuestionDAL,
} from "@/data-access/questions/dal";

/**
 * Question mutations.
 *
 * Every action has the `(prevState, formData)` shape `useActionState` requires.
 * Session and CSRF are re-checked inside the DAL transport, never here.
 */

const CHOICE_TYPES = new Set([
  "SINGLE_CHOICE",
  "MULTIPLE_CHOICE",
  "TRUE_FALSE",
]);

/** The draft editor and the list both show the assessment. */
function revalidateQuestions(assessmentId) {
  revalidatePath(`/teacher/assessments/${assessmentId}`);
  revalidatePath("/teacher/assessments");
  revalidatePath("/teacher");
}

/**
 * Reads the options of a choice question from the form.
 *
 * The form renders a fixed grid, so a blank label is "this slot is unused" and
 * is skipped rather than sent as an empty option.
 */
function readOptions(formData, type) {
  if (type === "TRUE_FALSE") {
    // Fixed by § 2.11: two options, keys T and F.
    const correct = String(formData.get("tfCorrect") ?? "T");
    return [
      { key: "T", label: "True", isCorrect: correct === "T" },
      { key: "F", label: "False", isCorrect: correct === "F" },
    ];
  }

  const keys = formData.getAll("optionKey").map((value) => String(value));
  const labels = formData.getAll("optionLabel").map((value) => String(value));
  const correct = new Set(
    formData.getAll("optionCorrect").map((value) => Number(value)),
  );

  return labels
    .map((label, index) => ({
      key: (keys[index] ?? "").trim() || String.fromCharCode(65 + index),
      label: label.trim(),
      isCorrect: correct.has(index),
    }))
    .filter((option) => option.label.length > 0);
}

/**
 * Reads accepted answers for a written question: one per line.
 */
function readAcceptedAnswers(formData) {
  return String(formData.get("acceptedAnswers") ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((value) => ({ value }));
}

function readGradingConfig(formData) {
  const serialized = String(formData.get("gradingConfig") ?? "").trim();
  if (!serialized) return { ok: true, config: {} };

  try {
    const config = JSON.parse(serialized);
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      return { ok: false };
    }
    return { ok: true, config };
  } catch {
    return { ok: false };
  }
}

/**
 * Builds the request body for a question.
 *
 * The form serializes the teacher-authored strategy as JSON. The API remains
 * the validation boundary for known fields and preserves forward-compatible
 * unknown keys.
 */
function buildBody(formData) {
  const type = String(formData.get("type") ?? "").trim();
  const prompt = String(formData.get("prompt") ?? "").trim();
  const points = Number(formData.get("points"));
  const explanation = String(formData.get("explanation") ?? "").trim();

  if (!type) return { ok: false, message: "Choose a question type." };
  if (!prompt) return { ok: false, message: "A prompt is required." };
  if (!Number.isFinite(points) || points <= 0) {
    return { ok: false, message: "Points must be greater than zero." };
  }

  const body = { type, prompt, points };
  const parsedConfig = readGradingConfig(formData);

  if (!parsedConfig.ok) {
    return { ok: false, message: "Review the grading options and try again." };
  }

  if (explanation) body.explanation = explanation;

  if (CHOICE_TYPES.has(type)) {
    const options = readOptions(formData, type);
    const documentedDefaults = {
      partialCredit: "ALL_OR_NOTHING",
      distractorPenalty: "NONE",
    };

    if (type !== "TRUE_FALSE" && options.length < 2) {
      return { ok: false, message: "A choice question needs two options." };
    }

    const correctCount = options.filter((option) => option.isCorrect).length;

    if (type === "MULTIPLE_CHOICE") {
      if (correctCount < 1) {
        return { ok: false, message: "Mark at least one correct option." };
      }
    } else if (correctCount !== 1) {
      return { ok: false, message: "Mark exactly one correct option." };
    }

    body.gradingConfig = { ...documentedDefaults, ...parsedConfig.config };
    body.options = options;
    return { ok: true, body, type };
  }

  // Written answers: short text uses explicit normalization settings; command
  // questions can use exact alternatives or a token-group rubric.
  const acceptedAnswers = readAcceptedAnswers(formData);

  if (type === "SHORT_TEXT" && acceptedAnswers.length === 0) {
    return { ok: false, message: "Add at least one accepted answer." };
  }

  if (type === "SHORT_TEXT") {
    body.gradingConfig = {
      ...parsedConfig.config,
      matchMode: "EXACT_AFTER_NORMALIZATION",
    };
  } else {
    const matchMode = String(
      formData.get("matchMode") ??
        parsedConfig.config.matchMode ??
        "EXACT_ONE_OF",
    );

    if (matchMode === "TOKEN_GROUPS") {
      const groups = Array.isArray(parsedConfig.config.groups)
        ? parsedConfig.config.groups
        : [];
      if (groups.length === 0) {
        return { ok: false, message: "Add at least one grading group." };
      }
      body.gradingConfig = { ...parsedConfig.config, matchMode, groups };
    } else {
      if (acceptedAnswers.length === 0) {
        return { ok: false, message: "Add at least one accepted answer." };
      }
      body.gradingConfig = {
        ...parsedConfig.config,
        matchMode: "EXACT_ONE_OF",
      };
    }
  }

  body.acceptedAnswers = acceptedAnswers;

  return { ok: true, body, type };
}

/**
 * `POST /api/assessments/:assessmentId/draft/questions`.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function createQuestion(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();

  if (!assessmentId) {
    return { success: false, message: "An assessment is required." };
  }

  const built = buildBody(formData);

  if (!built.ok) return { success: false, message: built.message };

  const result = await createQuestionDAL(assessmentId, built.body);

  if (!result.success) {
    return { success: false, message: result.message || "Could not add it." };
  }

  revalidateQuestions(assessmentId);
  return { success: true, message: result.message };
}

/**
 * `DELETE /api/assessments/:assessmentId/draft/questions/:questionId`.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function deleteQuestion(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();
  const questionId = String(formData.get("questionId") ?? "").trim();

  if (!assessmentId || !questionId) {
    return { success: false, message: "A question is required." };
  }

  const result = await deleteQuestionDAL(assessmentId, questionId);

  if (!result.success) {
    return {
      success: false,
      message: result.message || "Could not delete it.",
    };
  }

  revalidateQuestions(assessmentId);
  return { success: true, message: result.message };
}

/**
 * `PATCH /api/assessments/:assessmentId/draft/questions/:questionId`.
 *
 * Exposed for the same reason as `updateQuestionDAL` exists: the backend
 * supports a partial correction even though this step ships only add and
 * delete in the UI.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function updateQuestion(_prevState, formData) {
  const assessmentId = String(formData.get("assessmentId") ?? "").trim();
  const questionId = String(formData.get("questionId") ?? "").trim();

  if (!assessmentId || !questionId) {
    return { success: false, message: "A question is required." };
  }

  const built = buildBody(formData);

  if (!built.ok) return { success: false, message: built.message };

  const result = await updateQuestionDAL(assessmentId, questionId, built.body);

  if (!result.success) {
    return { success: false, message: result.message || "Could not save it." };
  }

  revalidateQuestions(assessmentId);
  return { success: true, message: result.message };
}
