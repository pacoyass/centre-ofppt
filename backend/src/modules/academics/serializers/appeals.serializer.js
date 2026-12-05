import { toServerTimeIso } from '../../../core/utils/serialize.js';

/**
 * Appeal response shaping — `api_contracts.md` § 8.
 *
 * An allow-list: `decidedByUserId`, `studentProfileId`, the attempt's internal
 * links and the version's assessment id are not mapped, so a component cannot
 * render them even if a payload started carrying them.
 *
 * ## The thread
 *
 * `messages` is the stored `AppealMessage` list **as the reader is allowed to see
 * it**. The service filters `INTERNAL` rows in the query for a student, so this
 * serializer maps what it is given and adds nothing. `studentMessage` and
 * `decisionMessage` are kept as their own fields because they are the two
 * entries that exist before any message row does.
 *
 * ## What an action flag means
 *
 * `actions.canDecide` is `true` only for the owning teacher on an open appeal.
 * `canWithdraw` is always `false` in this slice: withdrawal is documented
 * (BR-8.6) but its endpoint is not implemented, and a flag that promised it would
 * be a button that does nothing.
 */

/**
 * The disputed answer, with the grade it was given.
 *
 * `null` for an `OVERALL` appeal: § 8 asks for "the disputed answer", and an
 * overall appeal disputes none in particular. Selections are sorted so two reads
 * of the same answer never differ, exactly like the attempt serializer.
 *
 * @param {object|null|undefined} answer
 * @returns {object|null}
 */
function toDisputedAnswerDTO(answer) {
  if (!answer?.id) return null;

  return {
    answerId: answer.id,
    questionId: answer.questionId ?? null,
    textAnswer: answer.textAnswer ?? null,
    selectedOptionIds: (answer.selections ?? [])
      .map((selection) => selection.optionId)
      .sort(),
    grade: answer.grade
      ? {
          awardedPoints: answer.grade.awardedPoints,
          maxPoints: answer.grade.maxPoints,
          gradingStrategy: answer.grade.gradingStrategy ?? null,
          gradingEngineVersion: answer.grade.gradingEngineVersion ?? null,
          // The engine's own rule-level record (BR-6.2) — the detail the
          // contract means by "grade breakdown", passed through as stored.
          breakdown: answer.grade.breakdown ?? null,
          source: answer.grade.source ?? null,
          gradedAt: answer.grade.gradedAt ?? null,
        }
      : null,
  };
}

/**
 * The attempt context an appeal is argued against.
 *
 * BR-7.3 is enforced here rather than trusted from the caller: the score,
 * percentage and revision are mapped **only** when the result carries a
 * `publishedAt`. An appeal cannot exist on an unpublished result (BR-8.2), so
 * this never withholds anything today — which is the point: the guarantee does
 * not depend on that precondition holding for ever.
 *
 * @param {object|null|undefined} attempt
 * @returns {object|null}
 */
function toAppealAttemptContextDTO(attempt) {
  if (!attempt?.id) return null;

  const result = attempt.result ?? null;
  const published = result?.publishedAt != null;

  return {
    attemptId: attempt.id,
    status: attempt.status ?? null,
    submittedAt: attempt.submittedAt ?? null,
    result: result
      ? {
          score: published ? result.score : null,
          maxScore: published ? result.maxScore : null,
          percentage: published ? result.percentage : null,
          revision: published ? (result.revision ?? null) : null,
          publishedAt: result.publishedAt ?? null,
          published,
        }
      : null,
  };
}

/**
 * @param {object|null|undefined} appeal
 * @param {{canDecide?: boolean, canWithdraw?: boolean}} [actions]
 * @returns {object|null}
 */
export function toAppealDTO(appeal, actions = {}) {
  if (!appeal?.id) return null;

  return {
    appealId: appeal.id,
    attemptId: appeal.attemptId,
    scope: appeal.scope,
    status: appeal.status,
    answerId: appeal.answerId ?? null,
    question: appeal.question
      ? {
          id: appeal.question.id,
          position: appeal.question.position,
          prompt: appeal.question.prompt,
        }
      : null,
    // § 8: "the disputed answer with grade breakdown".
    disputedAnswer: toDisputedAnswerDTO(appeal.answer),
    // § 8: "its attempt/result context".
    attempt: toAppealAttemptContextDTO(appeal.attempt),
    studentMessage: appeal.studentMessage,
    decisionMessage: appeal.decisionMessage ?? null,
    decidedAt: toServerTimeIso(appeal.decidedAt ?? null),
    createdAt: toServerTimeIso(appeal.createdAt ?? null),
    resolutionGradeHistoryId: appeal.resolutionGradeHistoryId ?? null,
    version: {
      id: appeal.attempt?.assessmentVersion?.id ?? null,
      assessmentId: appeal.attempt?.assessmentVersion?.assessment?.id ?? null,
      title: appeal.attempt?.assessmentVersion?.title ?? '',
      versionNumber: appeal.attempt?.assessmentVersion?.versionNumber ?? null,
    },
    student: appeal.studentProfile
      ? {
          id: appeal.studentProfile.id,
          firstName: appeal.studentProfile.firstName ?? '',
          lastName: appeal.studentProfile.lastName ?? '',
        }
      : null,
    thread: (Array.isArray(appeal.messages) ? appeal.messages : []).map(
      (message) => ({
        id: message.id,
        body: message.body,
        authorSide: message.authorSide,
        visibility: message.visibility,
        at: toServerTimeIso(message.createdAt ?? null),
      }),
    ),
    actions: {
      canDecide: actions.canDecide === true,
      canWithdraw: actions.canWithdraw === true,
    },
  };
}

/**
 * One row of `GET /api/appeals`.
 *
 * @param {object} item
 * @returns {object}
 */
function toAppealRowDTO(item) {
  return {
    appealId: item.appealId,
    attemptId: item.attemptId,
    scope: item.scope,
    status: item.status,
    assessmentTitle: item.assessmentTitle ?? '',
    versionId: item.versionId ?? null,
    question: item.question
      ? {
          id: item.question.id,
          position: item.question.position,
          prompt: item.question.prompt,
        }
      : null,
    // Null for a student reader: they already know it is their own appeal, and
    // the list is scoped to them anyway.
    student: item.student
      ? {
          id: item.student.id,
          firstName: item.student.firstName ?? '',
          lastName: item.student.lastName ?? '',
        }
      : null,
    createdAt: toServerTimeIso(item.createdAt ?? null),
    decidedAt: toServerTimeIso(item.decidedAt ?? null),
  };
}

/**
 * The paginated appeal list.
 *
 * @param {object} page
 * @returns {object}
 */
export function toAppealListDTO(page) {
  const items = Array.isArray(page?.items) ? page.items : [];

  return {
    items: items.map(toAppealRowDTO),
    total: Number.isFinite(page?.total) ? page.total : items.length,
    page: Number.isFinite(page?.page) ? page.page : 1,
    limit: Number.isFinite(page?.limit) ? page.limit : 0,
    totalPages: Number.isFinite(page?.totalPages) ? page.totalPages : 0,
  };
}

/**
 * The decision outcome: the appeal, and what the decision did to the score.
 *
 * `previousScore`/`newScore` are the stored decimal strings. They are equal when
 * an acceptance changed nothing, which BR-8.11 allows and which the UI states
 * explicitly rather than implying a change.
 *
 * @param {{appeal?: object, scoreChanged?: boolean, previousScore?: unknown,
 *   newScore?: unknown, gradeHistoryId?: string|null}} outcome
 * @returns {object}
 */
export function toAppealDecisionDTO(outcome) {
  return {
    appeal: toAppealDTO(outcome?.appeal, {
      canDecide: false,
      canWithdraw: false,
    }),
    scoreChanged: outcome?.scoreChanged === true,
    previousScore: outcome?.previousScore?.toString?.() ?? null,
    newScore: outcome?.newScore?.toString?.() ?? null,
    gradeHistoryId: outcome?.gradeHistoryId ?? null,
  };
}
