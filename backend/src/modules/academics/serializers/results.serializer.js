import {
  toDecimalString,
  toServerTimeIso,
} from '../../../core/utils/serialize.js';

/**
 * Result response shaping — `api_contracts.md` § 7.
 *
 * Two audiences, two allow-lists, and the difference between them is the point
 * of this file:
 *
 * - **Teacher** (`toSubmissionListDTO`, `toSubmissionDetailDTO`): may see the
 *   answer key and every award, because reviewing the grading is the job.
 * - **Student** (`toStudentResultListDTO`, `toStudentResultDTO`): reaches this
 *   serializer only after the service has refused an unpublished result, so the
 *   values it maps are already lawful to disclose (BR-7.3, BR-7.4).
 *
 * Every decimal goes through `toDecimalString` (`"31.50"`), every instant through
 * `toServerTimeIso`, and `null` stays `null` — a result with no percentage is not
 * turned into `"0.00"`, and a missing history is not turned into a fabricated
 * one.
 *
 * The `breakdown` object is passed through as stored: it is the engine's own
 * rule-level record (BR-6.2), and re-shaping it here would invent a second
 * schema for it.
 */

/**
 * One option as a teacher or a published result may see it.
 *
 * @param {object} option
 * @param {boolean} withKey whether `isCorrect` may be disclosed
 * @returns {object}
 */
function toOptionDTO(option, withKey) {
  const dto = {
    id: option.id,
    key: option.key,
    label: option.label,
  };

  if (withKey) dto.isCorrect = option.isCorrect === true;

  return dto;
}

/**
 * @param {object|null|undefined} student
 * @returns {object|null}
 */
function toStudentDTO(student) {
  if (!student?.id) return null;

  return {
    id: student.id,
    firstName: typeof student.firstName === 'string' ? student.firstName : '',
    lastName: typeof student.lastName === 'string' ? student.lastName : '',
  };
}

/**
 * @param {object|null|undefined} result
 * @returns {object|null}
 */
function toResultSummaryDTO(result) {
  if (!result) return null;

  return {
    resultId: result.id ?? null,
    score: toDecimalString(result.score ?? null),
    maxScore: toDecimalString(result.maxScore ?? null),
    percentage: toDecimalString(result.percentage ?? null),
    revision: Number.isFinite(result.revision) ? result.revision : null,
    publishedAt: toServerTimeIso(result.publishedAt ?? null),
    computedAt: toServerTimeIso(result.computedAt ?? null),
    gradingEngineVersion: result.gradingEngineVersion ?? null,
  };
}

/**
 * One row of `GET /api/assessments/:assessmentId/submissions`.
 *
 * @param {object} item
 * @returns {object}
 */
function toSubmissionRowDTO(item) {
  return {
    attemptId: item.attemptId,
    student: toStudentDTO(item.student),
    status: item.status,
    submittedAt: toServerTimeIso(item.submittedAt ?? null),
    versionId: item.versionId ?? null,
    versionNumber: Number.isFinite(item.versionNumber)
      ? item.versionNumber
      : null,
    score: toDecimalString(item.score ?? null),
    maxScore: toDecimalString(item.maxScore ?? null),
    percentage: toDecimalString(item.percentage ?? null),
    publishedAt: toServerTimeIso(item.publishedAt ?? null),
    resultRevision: Number.isFinite(item.resultRevision)
      ? item.resultRevision
      : null,
  };
}

/**
 * The teacher's review list envelope.
 *
 * @param {object} page
 * @returns {object}
 */
export function toSubmissionListDTO(page) {
  const items = Array.isArray(page?.items) ? page.items : [];

  return {
    items: items.map(toSubmissionRowDTO),
    total: Number.isFinite(page?.total) ? page.total : items.length,
    page: Number.isFinite(page?.page) ? page.page : 1,
    limit: Number.isFinite(page?.limit) ? page.limit : 0,
    totalPages: Number.isFinite(page?.totalPages) ? page.totalPages : 0,
  };
}

/**
 * One reviewed question — the answer, its award and the answer key.
 *
 * @param {object} question
 * @returns {object}
 */
function toReviewQuestionDTO(question) {
  return {
    questionId: question.questionId,
    position: question.position,
    type: question.type,
    prompt: question.prompt,
    points: toDecimalString(question.points ?? null),
    textAnswer: question.textAnswer ?? null,
    selectedOptionIds: question.selectedOptionIds ?? [],
    options: (question.options ?? []).map((option) =>
      toOptionDTO(option, true),
    ),
    awarded: toDecimalString(question.grade?.awardedPoints ?? null),
    maxPoints: toDecimalString(question.grade?.maxPoints ?? null),
    gradingStrategy: question.grade?.gradingStrategy ?? null,
    gradingEngineVersion: question.grade?.gradingEngineVersion ?? null,
    breakdown: question.grade?.breakdown ?? null,
    source: question.grade?.source ?? null,
    gradedAt: toServerTimeIso(question.grade?.gradedAt ?? null),
  };
}

/**
 * The teacher's single-submission review.
 *
 * @param {object|null|undefined} review
 * @returns {object|null}
 */
export function toSubmissionDetailDTO(review) {
  if (!review?.attemptId) return null;

  return {
    attemptId: review.attemptId,
    status: review.status,
    submittedAt: toServerTimeIso(review.submittedAt ?? null),
    expiresAt: toServerTimeIso(review.expiresAt ?? null),
    student: toStudentDTO(review.student),
    version: {
      id: review.version?.id ?? null,
      title: review.version?.title ?? '',
      versionNumber: review.version?.versionNumber ?? null,
      totalPoints: toDecimalString(review.version?.totalPoints ?? null),
    },
    result: toResultSummaryDTO(review.result),
    questions: (review.questions ?? []).map(toReviewQuestionDTO),
    history: (review.history ?? []).map((row) => ({
      source: row.source,
      previousScore: toDecimalString(row.previousScore ?? null),
      newScore: toDecimalString(row.newScore ?? null),
      reason: row.reason ?? null,
      at: toServerTimeIso(row.createdAt ?? null),
      resultRevisionAfter: row.resultRevisionAfter ?? null,
    })),
  };
}

/**
 * The publication outcome — `{ published, skipped }`, exactly as § 7 publishes
 * it, plus the instant when anything was published.
 *
 * @param {{published?: number, skipped?: number, publishedAt?: Date|null}} outcome
 * @returns {object}
 */
export function toPublishResultsDTO(outcome) {
  return {
    published: Number.isFinite(outcome?.published) ? outcome.published : 0,
    skipped: Number.isFinite(outcome?.skipped) ? outcome.skipped : 0,
    publishedAt: toServerTimeIso(outcome?.publishedAt ?? null),
  };
}

/**
 * The student's result list — published rows only, filtered in the query.
 *
 * @param {object} page
 * @returns {object}
 */
export function toStudentResultListDTO(page) {
  const items = Array.isArray(page?.items) ? page.items : [];

  return {
    items: items.map((item) => ({
      resultId: item.resultId,
      attemptId: item.attemptId,
      assessmentTitle: item.assessmentTitle,
      versionId: item.versionId,
      status: item.status,
      submittedAt: toServerTimeIso(item.submittedAt ?? null),
      score: toDecimalString(item.score ?? null),
      maxScore: toDecimalString(item.maxScore ?? null),
      percentage: toDecimalString(item.percentage ?? null),
      publishedAt: toServerTimeIso(item.publishedAt ?? null),
      revision: Number.isFinite(item.revision) ? item.revision : null,
    })),
    total: Number.isFinite(page?.total) ? page.total : items.length,
    page: Number.isFinite(page?.page) ? page.page : 1,
    limit: Number.isFinite(page?.limit) ? page.limit : 0,
    totalPages: Number.isFinite(page?.totalPages) ? page.totalPages : 0,
  };
}

/**
 * One published result, with the per-question disclosure BR-7.4 allows.
 *
 * `breakdownSummary` stays `null`: the engine's `breakdown` array is the stored
 * truth (BR-6.2) and the contract's prose summary has no producer in this
 * codebase. Inventing one here would be a second description of the same grade.
 *
 * @param {object|null|undefined} result
 * @returns {object|null}
 */
export function toStudentResultDTO(result) {
  if (!result?.attemptId) return null;

  return {
    attemptId: result.attemptId,
    status: result.status,
    submittedAt: toServerTimeIso(result.submittedAt ?? null),
    version: {
      id: result.version?.id ?? null,
      title: result.version?.title ?? '',
      versionNumber: result.version?.versionNumber ?? null,
      totalPoints: toDecimalString(result.version?.totalPoints ?? null),
    },
    result: toResultSummaryDTO(result.result),
    questions: (result.questions ?? []).map((question) => ({
      answerId: question.answerId ?? null,
      questionId: question.questionId,
      position: question.position,
      type: question.type,
      prompt: question.prompt,
      points: toDecimalString(question.points ?? null),
      textAnswer: question.textAnswer ?? null,
      selectedOptionIds: question.selectedOptionIds ?? [],
      correctOptionIds: question.correctOptionIds ?? [],
      options: (question.options ?? []).map((option) =>
        toOptionDTO(option, true),
      ),
      awarded: toDecimalString(question.awarded ?? null),
      maxPoints: toDecimalString(question.maxPoints ?? null),
      breakdownSummary: null,
      breakdown: question.breakdown ?? null,
      gradingStrategy: question.gradingStrategy ?? null,
    })),
    history: (result.history ?? []).map((row) => ({
      source: row.source,
      previousScore: toDecimalString(row.previousScore ?? null),
      newScore: toDecimalString(row.newScore ?? null),
      reason: row.reason ?? null,
      at: toServerTimeIso(row.createdAt ?? null),
    })),
  };
}
