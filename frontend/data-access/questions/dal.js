import { cache } from "react";
import "server-only";

import { apiRequest } from "@/data-access/api-client";
import { verifySession } from "@/data-access/auth/dal";
import { mutateRequest } from "@/data-access/request";
import { mapToQuestionDTO, mapToQuestionListDTO } from "./dto";

/**
 * Draft questions DAL — the only module that talks to
 * `/api/assessments/:id/draft/questions` (AGENTS.md Data Security Rules,
 * rules 1 and 3).
 *
 * The path is the documented one, not an invented shortcut: questions belong to
 * the draft version of an assessment, and the backend refuses a write once that
 * version is published.
 */

const QUESTION_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  ERROR: "error",
});

const basePath = (assessmentId) =>
  `/assessments/${encodeURIComponent(assessmentId)}/draft/questions`;

/**
 * Every question of the assessment's current version.
 *
 * @param {string} assessmentId
 * @returns {Promise<{ state: string, questions: object[], message?: string }>}
 */
export const getQuestionsDAL = cache(async (assessmentId) => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: QUESTION_READ_STATE.UNAUTHENTICATED, questions: [] };
  }

  if (!assessmentId) {
    return { state: QUESTION_READ_STATE.NOT_FOUND, questions: [] };
  }

  const result = await apiRequest(basePath(assessmentId), {
    accessToken: session.accessToken,
  });

  if (!result.ok) {
    const state =
      result.status === 404
        ? QUESTION_READ_STATE.NOT_FOUND
        : QUESTION_READ_STATE.ERROR;

    return { state, questions: [], message: result.message };
  }

  return {
    state: QUESTION_READ_STATE.OK,
    questions: mapToQuestionListDTO(result.data),
  };
});

/**
 * @param {string} assessmentId
 * @param {object} body the validated question
 * @returns {Promise<{ success: boolean, message: string, questionId?: string, status?: number }>}
 */
export async function createQuestionDAL(assessmentId, body) {
  const result = await mutateRequest(basePath(assessmentId), "POST", body);

  if (!result.success) return result;

  const created = mapToQuestionDTO(result.data);

  return {
    success: true,
    message: `Question ${created?.position ?? ""} added.`.replace("  ", " "),
    questionId: created?.id ?? null,
  };
}

/**
 * @param {string} assessmentId
 * @param {string} questionId
 * @param {object} body
 * @returns {Promise<{ success: boolean, message: string, status?: number }>}
 */
export async function updateQuestionDAL(assessmentId, questionId, body) {
  const result = await mutateRequest(
    `${basePath(assessmentId)}/${encodeURIComponent(questionId)}`,
    "PATCH",
    body,
  );

  if (!result.success) return result;

  return { success: true, message: "Question saved." };
}

/**
 * @param {string} assessmentId
 * @param {string} questionId
 * @returns {Promise<{ success: boolean, message: string, status?: number }>}
 */
export async function deleteQuestionDAL(assessmentId, questionId) {
  const result = await mutateRequest(
    `${basePath(assessmentId)}/${encodeURIComponent(questionId)}`,
    "DELETE",
  );

  if (!result.success) return result;

  return { success: true, message: "Question deleted." };
}
